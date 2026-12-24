import { uiText } from '../../i18n/uiText'
import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { appendFileSync } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { createInterface } from 'node:readline'
import { hermesRuntimeManager, resolveManagedHermesLaunch, type HermesRuntimeManager } from './runtimeManager'
import {
  hermesRuntimeUpdateMarkerPath,
  readHermesRuntimeUpdateMarker,
  type HermesRuntimeUpdateMarker,
} from './runtimeUpdateMarker'
import {
  normalizeHermesUpdateChannel,
  OXLYC_APPROVED_HERMES,
  type HermesUpdateChannel,
} from './runtimeUpdateChannels'
import { hardenedFetchText } from '../../hardenedFetch'
import { stopOwnedHermesProcess } from './runtimeProcess'
import { hermesRuntimeInstallerPath, prepareHermesUpdateCandidate } from './runtimeUpdateCandidate'
import { prepareHermesDesktopUpdate } from './runtimeDesktopUpdate'
import { hermesAppRoot, hermesDesktopUpdateState } from './runtimeDesktopRelease'

const execFileAsync = promisify(execFile)
const OFFICIAL_LATEST_RELEASE_URL = 'https://api.github.com/repos/NousResearch/hermes-agent/releases/latest'
const OFFICIAL_COMMIT_URL = 'https://api.github.com/repos/NousResearch/hermes-agent/commits'

export type HermesRuntimeUpdateCheck = {
  channel: HermesUpdateChannel
  available: boolean
  currentVersion: string
  latestVersion: string
  currentSha: string
  latestSha: string
  source: 'git' | 'github' | 'cnb' | 'pypi'
  distribution?: 'portable' | 'official'
  action?: 'install' | 'update' | 'switch' | 'none'
  behindCount?: number
  error?: string
  desktopVersion?: string
  desktopUpdateRequired?: boolean
}

export type HermesRuntimeUpdateEvent = {
  phase: 'checking' | 'available' | 'up-to-date' | 'updating' | 'completed' | 'error'
  percent: number
  message?: string
  version?: string
}

async function resolvePython(): Promise<string> {
  const launch = resolveManagedHermesLaunch()
  if (!launch || !/python(?:\.exe)?$/iu.test(launch.command)) {
    throw new Error('当前 Hermes 不是由可更新的 Python 运行时启动。')
  }
  return launch.command
}

async function installedVersion(python: string, marker: HermesRuntimeUpdateMarker | null): Promise<string> {
  const { stdout } = await execFileAsync(python, ['-c', "from importlib.metadata import version; print(version('hermes-agent'))"], {
    windowsHide: true,
    timeout: 15_000,
  })
  return hermesRuntimeProductVersion(stdout.trim(), marker)
}

function managedRelease(marker: HermesRuntimeUpdateMarker | null): marker is HermesRuntimeUpdateMarker & { source: string } {
  return !!marker && (marker.source === 'editable-archive' || marker.source === 'official-release')
    && /^[a-f0-9]{40}$/u.test(marker.sha) && /^\d{1,3}\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/u.test(marker.version)
}

export function hermesRuntimeProductVersion(packageVersion: string, marker: HermesRuntimeUpdateMarker | null): string {
  // Several releases can share one Python distribution version (e.g. 1.0.6).
  if (managedRelease(marker)) return marker.version
  return packageVersion === '0.0.0' && marker ? marker.version : packageVersion || 'unknown'
}

const HERMES_UPDATE_ERROR_EXPLANATIONS: ReadonlyArray<readonly [RegExp, string]> = [
  [/certificate_verify_failed|certificate verify failed/iu, 'HTTPS 证书校验失败，请检查系统时间、代理或证书设置'],
  [/name resolution|getaddrinfo|failed to establish a new connection|connection (?:reset|refused)|urlopen error/iu, '网络或 DNS 无法连接 Hermes 官方源'],
  [/timed?\s*out|etimedout/iu, '网络或安装步骤超时'],
  [/http error 401|http 401/iu, 'Hermes 官方源拒绝了未授权请求'],
  [/http error 403|http 403/iu, 'Hermes 官方源拒绝访问，可能是代理限制或请求频率过高'],
  [/http error 404|http 404/iu, '目标 Hermes 提交或下载文件不存在'],
  [/no space left on device|enospc/iu, '磁盘可用空间不足'],
  [/permission denied|eacces|eperm/iu, '没有权限修改 Hermes 运行时文件，请关闭占用程序或检查目录权限'],
  [/no matching distribution found|could not find a version that satisfies/iu, '当前 Python 或 Windows 环境没有匹配的依赖版本'],
  [/failed building wheel|could not build wheels?/iu, 'Python 依赖构建失败'],
  [/subprocess-exited-with-error|subprocess.*returned non-zero/iu, 'Python 安装子进程执行失败，通常是依赖安装或构建错误'],
  [/no module named|modulenotfounderror/iu, '更新所需的 Python 模块缺失'],
  [/no such file or directory|enoent/iu, '更新所需的文件或程序不存在'],
  [/surrogates not allowed|codec can(?:not|'t) encode character/iu, '路径或文件名包含 Windows 无法编码的异常字符'],
  [/paths have collided|case-sensitive paths colliding/iu, 'Hermes 源码包含在 Windows 下发生大小写冲突的路径'],
  [/unexpected hermes archive redirect/iu, '下载被重定向到非官方地址，可能受到代理或网络劫持影响'],
  [/hermes archive exceeds size limit/iu, '下载文件超过 Dopi 的安全大小限制'],
  [/unsafe archive member|archive member escaped destination/iu, '下载归档包含不安全路径，已停止安装'],
  [/incompatible/iu, '新版 Hermes 缺少 Dopi 所需接口，已阻止继续使用'],
]

/** Match diagnostics from the failed step, never source text in an echoed command. */
export function explainHermesUpdateError(value: unknown): string {
  const message = value instanceof Error ? value.message.trim() : String(value || '').trim()
  let original = message || 'Hermes update failed'
  if (/^Command failed:/iu.test(original)) {
    const processError = value as { stderr?: string | Buffer; killed?: boolean; code?: string }
    if (processError.killed || processError.code === 'ETIMEDOUT') return 'Hermes 更新步骤超时，请重试。'
    original = String(processError.stderr || '').trim().split(/\r?\n/u).at(-1)?.slice(-500) || 'Hermes 更新步骤执行失败，请重试。'
  }
  const explanation = HERMES_UPDATE_ERROR_EXPLANATIONS.find(([pattern]) => pattern.test(original))?.[1]
  return explanation ? `${original}（${explanation}）` : original
}

export function redactHermesUpdateLog(message: string): string {
  return message.replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/giu, '$1[redacted]@')
    .replace(/\b(API_SERVER_KEY|HERMES_DASHBOARD_SESSION_TOKEN|[A-Z_]*API_KEY)\s*[=:]\s*[^\s]+/gu, '$1=[redacted]')
    .replace(/\bBearer\s+[^\s]+/giu, 'Bearer [redacted]')
}

export function isOfficialHermesRemote(remote: string): boolean {
  const normalized = remote.trim().toLowerCase()
    .replace(/^git@github\.com:/u, 'https://github.com/')
    .replace(/\.git$/u, '')
    .replace(/\/$/u, '')
  return normalized === 'https://github.com/nousresearch/hermes-agent'
}

export function gitUpdateAvailable(currentSha: string, latestSha: string, behindCount: number): boolean {
  return currentSha !== latestSha && behindCount > 0
}

export function githubCommitSha(text: string): string {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new Error('Hermes 官方版本接口返回了无效数据。')
  }
  const sha = typeof value === 'object' && value !== null && 'sha' in value
    ? String((value as { sha?: unknown }).sha || '')
    : ''
  if (!/^[a-f0-9]{40}$/u.test(sha)) throw new Error('Hermes 官方版本接口没有返回有效提交。')
  return sha
}

/** Prefer the product version published on a GitHub Release (not pyproject tip, which may be 0.0.0). */
export function githubReleaseProductVersion(name: string, body = ''): string {
  // Release tags are date stamps (v2026.9.24); product versions stay semver-like (0.21.5).
  const productVersion = /\bv?(\d{1,3}\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)\b/gu
  for (const source of [name, body]) {
    for (const match of source.matchAll(productVersion)) {
      const version = match[1]
      const major = Number(version.split('.')[0])
      if (Number.isFinite(major) && major < 2000) return version
    }
  }
  throw new Error('Hermes 官方 Release 没有提供有效产品版本号。')
}

export function githubLatestRelease(text: string): { tagName: string; version: string } {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new Error('Hermes 官方 Release 接口返回了无效数据。')
  }
  const record = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : null
  if (!record || record.draft === true) throw new Error('Hermes 官方 Release 不可用。')
  const tagName = typeof record.tag_name === 'string' ? record.tag_name.trim() : ''
  if (!tagName || /[\s\\/]/.test(tagName)) throw new Error('Hermes 官方 Release 没有返回有效标签。')
  const name = typeof record.name === 'string' ? record.name : ''
  const body = typeof record.body === 'string' ? record.body : ''
  return { tagName, version: githubReleaseProductVersion(name, body) }
}

async function officialGithubLatestRelease(): Promise<{ version: string; sha: string; tagName: string }> {
  // Formal Releases carry the product version (e.g. 0.21.5). Tags are date stamps
  // (e.g. v2026.9.24); resolve the tag to a commit so archive install stays SHA-keyed.
  const options = {
    timeoutMs: 30_000,
    maxBytes: 512 * 1024,
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'oxlyc-hermes-updater' },
  }
  const release = await hardenedFetchText(OFFICIAL_LATEST_RELEASE_URL, options)
  const { tagName, version } = githubLatestRelease(release.text)
  const commit = await hardenedFetchText(`${OFFICIAL_COMMIT_URL}/${encodeURIComponent(tagName)}`, options)
  return { version, sha: githubCommitSha(commit.text), tagName }
}

export function hermesTargetIsOlder(currentVersion: string, targetVersion: string): boolean {
  const parse = (value: string) => value.match(/^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/u)?.slice(1).map(Number)
  const current = parse(currentVersion)
  const target = parse(targetVersion)
  if (!current || !target) return false
  for (let index = 0; index < 3; index += 1) {
    if (current[index] !== target[index]) return target[index] < current[index]
  }
  return false
}

export function archiveUpdateAvailable(currentSha: string, targetSha: string, currentVersion = '', targetVersion = ''): boolean {
  if (hermesTargetIsOlder(currentVersion, targetVersion)) return false
  return !/^[a-f0-9]{40}$/u.test(currentSha) || currentSha !== targetSha
}

export async function checkHermesRuntimeUpdate(
  requestedChannel: HermesUpdateChannel = 'stable',
): Promise<HermesRuntimeUpdateCheck> {
  const channel = normalizeHermesUpdateChannel(requestedChannel)
  const python = await resolvePython()
  const marker = readHermesRuntimeUpdateMarker(python)
  const currentVersion = await installedVersion(python, marker)
  const installedSha = marker?.sha || `installed:${currentVersion}`
  const needsStamp = managedRelease(marker)
    && !await hasReleaseStamp(path.join(updatedSourceRoot(python, marker.sha), 'install-stamp.json'), marker.sha, marker.version)

  if (channel === 'stable') {
    return includeHermesDesktopUpdate({
      channel,
      available: archiveUpdateAvailable(installedSha, OXLYC_APPROVED_HERMES.sha, currentVersion, OXLYC_APPROVED_HERMES.version),
      currentVersion,
      latestVersion: OXLYC_APPROVED_HERMES.version,
      currentSha: installedSha,
      latestSha: OXLYC_APPROVED_HERMES.sha,
      source: 'github',
    }, needsStamp)
  }

  // 「最新」跟随官方 GitHub Releases（产品版本如 0.21.5），不跟随 main tip / pyproject 0.0.0。
  const official = await officialGithubLatestRelease()
  return includeHermesDesktopUpdate({
    channel,
    available: archiveUpdateAvailable(installedSha, official.sha, currentVersion, official.version),
    currentVersion,
    latestVersion: official.version,
    currentSha: installedSha,
    latestSha: official.sha,
    source: 'github',
  }, needsStamp)
}

export async function includeHermesDesktopUpdate(check: HermesRuntimeUpdateCheck, needsStamp = false): Promise<HermesRuntimeUpdateCheck> {
  // An older approved channel must still allow repairing the installed newer UI, without downgrading the Agent.
  const target = hermesTargetIsOlder(check.currentVersion, check.latestVersion) && /^[a-f0-9]{40}$/.test(check.currentSha)
    ? { ...check, latestVersion: check.currentVersion, latestSha: check.currentSha, available: false } : check
  if (hermesTargetIsOlder(target.currentVersion, target.latestVersion)) return target
  const desktop = await hermesDesktopUpdateState({ version: target.latestVersion, sha: target.latestSha })
  return { ...target, available: target.available || desktop.required || needsStamp, desktopVersion: desktop.version, desktopUpdateRequired: desktop.required }
}

export function hermesEditableInstallArgs(sourceRoot: string, python: string): string[] {
  return ['-B', hermesRuntimeInstallerPath(),
    sourceRoot, path.dirname(path.dirname(python))]
}

function updatedSourceRoot(python: string, sha: string): string {
  const marker = hermesRuntimeUpdateMarkerPath(python)
  return path.join(path.dirname(path.dirname(marker)), 'hermes-agent-sources', sha)
}

export async function pruneInactiveSourceCaches(python: string, keepSha: string, previousSha?: string): Promise<void> {
  if (!/^[a-f0-9]{40}$/u.test(keepSha)) return
  const sourcesRoot = path.dirname(updatedSourceRoot(python, keepSha))
  const entries = await fs.readdir(sourcesRoot, { withFileTypes: true }).catch(() => [])
  // 保留当前版本、上一可用版本及内置稳定版本，不能让缓存清理破坏回退来源。
  const keep = new Set([keepSha, previousSha, OXLYC_APPROVED_HERMES.sha])
  await Promise.all(entries.map(async (entry) => {
    const sha = entry.isDirectory() ? entry.name : entry.name.match(/^([a-f0-9]{40})\.zip$/u)?.[1]
    if (!sha || !/^[a-f0-9]{40}$/u.test(sha) || keep.has(sha)) return
    try {
      await fs.rm(path.join(sourcesRoot, entry.name), { recursive: entry.isDirectory(), force: true })
    } catch (error) {
      // Windows 文件占用是可延后的维护任务；下次成功更新时再次尝试。
      console.warn('[Hermes update] 旧源码缓存清理已延后，不影响更新结果:', entry.name, error)
    }
  }))
}

async function prepareOfficialGithubSource(
  python: string,
  sha: string,
  onProgress: (percent: number, message: string) => void,
): Promise<string> {
  const sourceRoot = updatedSourceRoot(python, sha)
  const pyproject = path.join(sourceRoot, 'pyproject.toml')
  if (await fs.stat(pyproject).then((entry) => entry.isFile(), () => false)) return sourceRoot

  onProgress(24, '正在准备 Hermes 官方源码…')
  const helper = path.join(hermesAppRoot, 'scripts/fetch-hermes-source.py')
  await new Promise<void>((resolve, reject) => {
    const child = spawn(python, ['-B', '-u', helper, sha, sourceRoot, '--update'], {
      windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' },
    })
    const lines = createInterface({ input: child.stdout })
    lines.on('line', message => onProgress(message.includes('解压') ? 28 : 24, message))
    let diagnostic = ''
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => { diagnostic = (diagnostic + chunk).slice(-2000) })
    child.once('error', reject)
    child.once('close', code => {
      if (code === 0) resolve()
      else reject(new Error(diagnostic.trim().split(/\r?\n/u).at(-1) || `Hermes 源码准备进程意外退出（${code}）。`))
    })
  })
  if (!await fs.stat(pyproject).then(entry => entry.isFile(), () => false)) {
    throw new Error('Hermes 源码准备后缺少 pyproject.toml。')
  }
  return sourceRoot
}

async function hasReleaseStamp(file: string, sha: string, version: string): Promise<boolean> {
  const text = await fs.readFile(file, 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error
    return null
  })
  if (text === null) return false
  let stamp
  try { stamp = JSON.parse(text) } catch { throw new Error('Hermes 安装版本标记损坏，请重新准备官方运行环境。') }
  if (stamp?.commit !== sha || stamp.baseVersion !== version || stamp.updateMechanism !== 'external') {
    throw new Error('Hermes 安装版本标记与官方发布记录不一致，已停止更新。')
  }
  return true
}

async function stampOfficialRelease(python: string, sourceRoot: string, target: HermesRuntimeUpdateCheck): Promise<void> {
  if (!/^\d{1,3}\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/u.test(target.latestVersion)) {
    throw new Error('Hermes 官方 Release 产品版本号无效。')
  }
  const file = path.join(sourceRoot, 'install-stamp.json')
  // Archive installs have no release tags. Use Hermes's official stamp writer
  // with the checked release identity, and prevent Git from reading OXLYC's parent checkout.
  const writer = path.join(sourceRoot, 'scripts', 'write_install_stamp.py')
  for (const entry of [path.dirname(sourceRoot), sourceRoot, path.dirname(writer), writer, file, path.join(sourceRoot, '.git')]) {
    const stat = await fs.lstat(entry).catch(error => {
      if (error.code !== 'ENOENT') throw error
      return null
    })
    if (stat?.isSymbolicLink() || (stat && path.basename(entry) === '.git')) {
      throw new Error('Hermes 更新目录包含链接或 Git 工作区，已停止写入版本标记。')
    }
  }
  if (await hasReleaseStamp(file, target.latestSha, target.latestVersion)) return
  if (!await fs.stat(writer).then(entry => entry.isFile(), () => false)) {
    throw new Error('Hermes 官方归档缺少版本标记工具，尚未修改运行时。')
  }
  const temporary = `${file}.${randomUUID()}.tmp`
  try {
    await execFileAsync(python, ['-B', writer,
      '--output', temporary, '--commit', target.latestSha, '--branch', `release/${target.latestVersion}`,
      '--base-version', target.latestVersion, '--distance', '0',
      '--source', 'oxlyc-release', '--distribution', 'desktop-app', '--update-mechanism', 'external',
    ], { windowsHide: true, timeout: 15_000,
      env: { ...process.env, PYTHONUTF8: '1', GIT_CEILING_DIRECTORIES: path.dirname(sourceRoot) },
    })
    if (!await hasReleaseStamp(temporary, target.latestSha, target.latestVersion)) throw new Error('Hermes 未生成官方安装版本标记。')
    if (!await hasReleaseStamp(file, target.latestSha, target.latestVersion)) await fs.rename(temporary, file)
  } finally { await fs.rm(temporary, { force: true }) }
}

function runEditableUpdate(
  python: string,
  sourceRoot: string,
  onProgress: (percent: number, message: string) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    let progress = 42
    let errorText = ''
    const child = spawn(python, hermesEditableInstallArgs(sourceRoot, python), {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PIP_NO_INPUT: '1', PIP_DEFAULT_TIMEOUT: '30', PIP_RETRIES: '2', PYTHONUTF8: '1' },
    })
    const timer = setTimeout(() => {
      void stopOwnedHermesProcess(child).then(
        () => reject(new Error('Hermes 官方依赖安装超时（30 分钟），已停止安装进程。')),
        reject,
      )
    }, 1_800_000)
    const consume = (chunk: Buffer, isError: boolean) => {
      const message = chunk.toString('utf8').trim().split(/\r?\n/u).at(-1) || ''
      if (isError) errorText = `${errorText}\n${chunk.toString('utf8')}`.trim().slice(-16000)
      progress = Math.min(92, progress + 3)
      if (message) onProgress(progress, message)
    }
    child.stdout.on('data', (chunk: Buffer) => consume(chunk, false))
    child.stderr.on('data', (chunk: Buffer) => consume(chunk, true))
    child.once('error', (error) => { clearTimeout(timer); reject(error) })
    child.once('exit', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve()
      else reject(new Error(errorText || `pip exited with code ${code}`))
    })
  })
}

/** Native DMs prefer the published CLI; bind it with the same guarded official
 * launcher writer used by BOT provisioning, never to a staging interpreter. */
async function prepareNativeLauncher(python: string, sourceRoot: string): Promise<void> {
  const helper = path.resolve(__dirname, '../../../resources/hermes-native-bots/prepare_home.py')
    .replace(/app\.asar([\\/])/, 'app.asar.unpacked$1')
  const script = 'import importlib.util,sys; s=importlib.util.spec_from_file_location("oxlyc_native",sys.argv[1]); m=importlib.util.module_from_spec(s); s.loader.exec_module(m); m.ensure_owned_launcher()'
  await execFileAsync(python, ['-B', '-c', script, helper], {
    windowsHide: true, timeout: 60_000, maxBuffer: 1024 * 1024,
    env: { ...process.env, PYTHONUTF8: '1', PYTHONPATH: sourceRoot },
  })
}

let updateInProgress = false

export async function installHermesRuntimeUpdate(
  target: HermesRuntimeUpdateCheck,
  emit: (event: HermesRuntimeUpdateEvent) => void,
  manager: HermesRuntimeManager = hermesRuntimeManager,
): Promise<{ ok: true; version: string } | { ok: false; error: string }> {
  if (updateInProgress) return { ok: false, error: 'Hermes 正在更新，请等待当前更新完成。' }
  updateInProgress = true
  const record = (event: HermesRuntimeUpdateEvent) => {
    try {
      const launch = resolveManagedHermesLaunch()
      if (launch) appendFileSync(`${hermesRuntimeUpdateMarkerPath(launch.command)}.log`, `${JSON.stringify({
        at: new Date().toISOString(), targetVersion: target.latestVersion, targetSha: target.latestSha,
        ...event, ...(event.message ? { message: redactHermesUpdateLog(event.message) } : {}),
      })}\n`, { encoding: 'utf8', mode: 0o600 })
    } catch { /* Diagnostic storage must not change the transaction outcome. */ }
    emit(event)
  }
  try { return await installHermesRuntimeUpdateTransaction(target, record, manager) }
  finally { updateInProgress = false }
}

async function installHermesRuntimeUpdateTransaction(
  target: HermesRuntimeUpdateCheck,
  emit: (event: HermesRuntimeUpdateEvent) => void,
  manager: HermesRuntimeManager = hermesRuntimeManager,
): Promise<{ ok: true; version: string } | { ok: false; error: string }> {
  let changedRuntime = false
  let suspended = false
  let python = ''
  let previousMarker: HermesRuntimeUpdateMarker | null = null
  let version: string
  let previousSourceRoot: string | undefined
  let candidate: Awaited<ReturnType<typeof prepareHermesUpdateCandidate>> | undefined
  let desktop: Awaited<ReturnType<typeof prepareHermesDesktopUpdate>> | undefined
  let previousReady: string | null = null
  try {
    if (!['git', 'github', 'pypi'].includes(target.source)) throw new Error('无效的 Hermes 更新来源。')
    if (target.source === 'git' && !/^[a-f0-9]{40}$/u.test(target.latestSha)) throw new Error('无效的 Hermes 更新版本。')
    if (target.source === 'github' && !/^[a-f0-9]{40}$/u.test(target.latestSha)) throw new Error('无效的 Hermes 官方提交。')
    if (target.source === 'pypi' && !/^pypi:\d+\.\d+\.\d+(?:[-+].+)?$/u.test(target.latestSha)) throw new Error('无效的 Hermes 包版本。')
    python = await resolvePython()
    previousMarker = readHermesRuntimeUpdateMarker(python)
    const currentVersion = await installedVersion(python, previousMarker)
    if (hermesTargetIsOlder(currentVersion, target.latestVersion)) {
      throw new Error(`当前 Hermes v${currentVersion} 比目标 v${target.latestVersion} 更新，已阻止降级。请重新检查更新。`)
    }
    previousSourceRoot = resolveManagedHermesLaunch()?.cwd
    previousReady = await fs.readFile(path.join(path.dirname(hermesRuntimeUpdateMarkerPath(python)), '.oxlyc-hermes-runtime-ready.json'), 'utf8').catch(() => null)
    // Prepare the exact checked commit before stopping the current service.
    // Git installs use an archive too: never mutate the only rollback checkout.
    const archiveSource = target.source === 'github' || target.source === 'git'
    const sourceRoot = archiveSource ? await prepareOfficialGithubSource(
      python,
      target.latestSha,
      (percent, message) => emit({ phase: 'updating', percent, message }),
    ) : undefined
    if (!sourceRoot) throw new Error('当前更新来源无法同步官方后端与界面，旧版本保持不变。请使用官方 Release 更新。')
    const release = { version: target.latestVersion, sha: target.latestSha }
    const sameRelease = previousMarker?.sha === release.sha && currentVersion === release.version
    const repairStamp = sameRelease && !await hasReleaseStamp(path.join(sourceRoot, 'install-stamp.json'), release.sha, release.version)
    if (!repairStamp || (await hermesDesktopUpdateState(release)).required) {
      emit({ phase: 'updating', percent: 30, message: uiText('preparingTheMatchingHermesInterfaceTheCurrentPage') })
      desktop = await prepareHermesDesktopUpdate(release, python, message => emit({ phase: 'updating', percent: 35, message }))
    }
    if (sameRelease) {
      // Hermes caches its version for the lifetime of the gateway. A stamp
      // repair needs a guarded restart, but never a dependency reinstall.
      if (repairStamp) {
        await manager.prepareForUpdate()
        await manager.pauseForUpdate()
        suspended = true
        await stampOfficialRelease(python, sourceRoot, target)
        await manager.restartForUpdateValidation(undefined, currentVersion)
      } else {
        await manager.verifyUpdateCompatibility(currentVersion)
      }
      await desktop?.commit()
      version = currentVersion
    } else {
      await stampOfficialRelease(python, sourceRoot, target)
      emit({ phase: 'updating', percent: 38, message: uiText('installingDependenciesInAnIsolatedEnvironmentTheCurrent') })
      candidate = await prepareHermesUpdateCandidate(python, sourceRoot)
      emit({ phase: 'updating', percent: 39, message: uiText('startingTheCandidateGatewayAndVerifyingRoleRouting') })
      await manager.verifyUpdateCandidate(sourceRoot, candidate.python, target.latestVersion)
      emit({ phase: 'updating', percent: 40, message: uiText('checkingCurrentHermesSessionsBeforeSwitching') })
      await manager.prepareForUpdate()
      emit({ phase: 'updating', percent: 41, message: uiText('finishingWorkAndPausingHermesAgentThroughIts') })
      await manager.pauseForUpdate()
      suspended = true
      await manager.suspendForUpdate()
      changedRuntime = true
      await runEditableUpdate(python, sourceRoot, (percent, message) => emit({ phase: 'updating', percent, message }))
      await prepareNativeLauncher(python, sourceRoot)
      const marker = hermesRuntimeUpdateMarkerPath(python)
      await fs.writeFile(`${marker}.tmp`, JSON.stringify({
        sha: target.latestSha, version: target.latestVersion, source: 'editable-archive',
      }), 'utf8')
      await fs.rm(marker, { force: true })
      await fs.rename(`${marker}.tmp`, marker)
      emit({ phase: 'updating', percent: 96, message: uiText('restartingHermesAgent') })
      // The public restart is intentionally blocked while an update owns the
      // runtime. Reuse the coordinator's scoped restart + API validation so
      // user requests stay blocked until the deployment is committed.
      await manager.restartForUpdateValidation(undefined, target.latestVersion)
      emit({ phase: 'updating', percent: 98, message: uiText('verifyingHermesRuntimeAndManagementPages') })
      version = target.latestVersion
      emit({ phase: 'updating', percent: 99, message: uiText('synchronizingTheEmbeddedInterfaceAndRuntimeSelectionFor') })
      if (!desktop) throw new Error('Hermes 官方界面尚未准备好，正在恢复先前版本。')
      await desktop.commit()
      await fs.writeFile(path.join(path.dirname(marker), '.oxlyc-hermes-runtime-ready.json'), JSON.stringify({
        sha: target.latestSha, pythonVersion: '3.14', verifiedAt: new Date().toISOString(),
      }), 'utf8')
    }
  } catch (caught) {
    let rollbackSuffix = ''
    try { await desktop?.rollback() }
    catch (error) { rollbackSuffix = ` 界面恢复失败：${explainHermesUpdateError(error)}。` }
    if (changedRuntime && python) {
      try {
        emit({ phase: 'updating', percent: 96, message: uiText('theUpdateDidNotFinishRestoringThePrevious') })
        await manager.suspendForUpdate()
        const previousSource = previousMarker ? updatedSourceRoot(python, previousMarker.sha) : ''
        const canRestorePrevious = previousSource
          ? await fs.stat(path.join(previousSource, 'pyproject.toml')).then((entry) => entry.isFile(), () => false)
          : false
        const rollbackRoot = canRestorePrevious
          ? previousSource
          : previousSourceRoot
        if (!rollbackRoot) throw new Error('更新前的 Hermes 源码目录不可用，无法可靠恢复。', { cause: caught })
        await runEditableUpdate(python, rollbackRoot, (_percent, message) => emit({ phase: 'updating', percent: 96, message: uiText('restoringHermes', { value1: message }) }))
        await prepareNativeLauncher(python, rollbackRoot)
        const marker = hermesRuntimeUpdateMarkerPath(python)
        if (canRestorePrevious && previousMarker) {
          await fs.writeFile(`${marker}.tmp`, JSON.stringify(previousMarker), 'utf8')
          await fs.rm(marker, { force: true })
          await fs.rename(`${marker}.tmp`, marker)
        } else {
          await fs.rm(marker, { force: true })
        }
        await manager.restartForUpdateValidation()
        const ready = path.join(path.dirname(marker), '.oxlyc-hermes-runtime-ready.json')
        if (previousReady === null) await fs.rm(ready, { force: true })
        else await fs.writeFile(ready, previousReady, 'utf8')
        rollbackSuffix += canRestorePrevious ? ' 已自动恢复更新前的 Hermes 核心。' : ' 已自动恢复 Dopi 内置运行时。'
      } catch (rollbackError) {
        rollbackSuffix += ` 自动恢复失败：${explainHermesUpdateError(rollbackError)}。请重新启动 Dopi 以触发运行时修复。`
      }
    } else if (suspended) {
      try { await manager.restartForUpdateValidation() } catch { /* probe will surface restart failure */ }
    }
    const baseError = explainHermesUpdateError(caught)
    const error = redactHermesUpdateLog(`${baseError}${rollbackSuffix}`)
    emit({ phase: 'error', percent: 0, message: error })
    return { ok: false, error }
  } finally {
    manager.cancelUpdatePreparation()
    await candidate?.dispose().catch(error => console.warn('[Hermes update] 候选环境清理已延后:', error))
    await desktop?.dispose().catch(error => console.warn('[Hermes update] 界面缓存清理已延后:', error))
  }
  // 更新事务到这里已经成功。缓存维护必须放在回退 catch 之外。
  emit({ phase: 'completed', percent: 100, version })
  if (changedRuntime && (target.source === 'github' || target.source === 'git')) {
    await pruneInactiveSourceCaches(python, target.latestSha, previousMarker?.sha)
      .catch((error) => console.warn('[Hermes update] 缓存维护已延后:', error))
  }
  return { ok: true, version }
}
