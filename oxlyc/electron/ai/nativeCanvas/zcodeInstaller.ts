import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import { net } from 'electron'
import { parse } from 'yaml'
import { supportsZCodeInstall, type ClientInstallProgress } from '../../shared/canvasClientSetup'
import { inactivityTimer } from '../inactivityTimer'
import { discoverZCodeInstallation } from './zcodeInstallation'

type Report = (progress: ClientInstallProgress) => void
type Release = { version: string; url: string; sha512: string; size: number }
type Dependencies = {
  platform: NodeJS.Platform
  arch: string
  fetch: (url: string, options: RequestInit) => Promise<Response>
  present: () => Promise<boolean>
  verify: (file: string) => Promise<void>
  launch: (file: string, args: string[]) => Promise<void>
}

const exec = promisify(execFile)
const publisherCheck = [
  "$ErrorActionPreference = 'Stop'",
  "$env:PSModulePath = Join-Path $PSHOME 'Modules'",
  '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
  '$sig = Get-AuthenticodeSignature -LiteralPath $env:DOPI_ZCODE_INSTALLER',
  "if ($sig.Status -ne 'Valid') { exit 2 }",
  '$sig.SignerCertificate.GetNameInfo([Security.Cryptography.X509Certificates.X509NameType]::SimpleName, $false)',
].join('\n')

// Require a trusted publisher independently of the hash served by the release endpoint.
async function verifyPublisher(file: string) {
  const shell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe')
  const { stdout } = await exec(shell, ['-NoProfile', '-NoLogo', '-NonInteractive', '-Command', publisherCheck], {
    env: { ...process.env, DOPI_ZCODE_INSTALLER: file }, encoding: 'utf8', windowsHide: true, timeout: 60_000,
  }).catch(error => {
    throw new Error('Windows 无法验证 ZCode 安装包的数字签名，已停止安装。请检查网络、系统时间和证书后重试。', { cause: error })
  })
  if (stdout.trim() !== '北京智谱华章科技股份有限公司') throw new Error('ZCode 安装包的签名发布者不匹配，已停止安装。')
}

async function launchInstaller(file: string, args: string[]) {
  const env = { ...process.env }
  for (const key of Object.keys(env)) if (/^(NODE_OPTIONS|NODE_PATH|ELECTRON_RUN_AS_NODE)$/i.test(key)) delete env[key]
  try {
    await exec(file, args, { cwd: path.dirname(file), env, windowsHide: true })
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    throw new Error('ZCode 安装程序未能完成' + (code ? '（' + code + '）' : '') + '，请检查磁盘空间与安装权限后重试。', { cause: error })
  }
}

const defaults: Dependencies = {
  platform: process.platform, arch: process.arch,
  fetch: (url, options) => net.fetch(url, options),
  present: async () => !!await discoverZCodeInstallation({ force: true }),
  verify: verifyPublisher, launch: launchInstaller,
}

// Official stable channel (1). Only the main process chooses the URL, platform and flags.
async function stableRelease(deps: Dependencies): Promise<Release> {
  const platform = deps.arch === 'arm64' ? 'windows-aarch64' : 'windows-x86_64'
  const url = 'https://zcode.z.ai/api/v1/releases/electron/manifest?platform=' + platform + '&channel=1'
  try {
    const response = await deps.fetch(url, {
      headers: { 'X-Platform': platform, 'X-Release-Channel': '1', Accept: 'application/x-yaml,text/yaml,text/plain,*/*' },
      credentials: 'omit', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(30_000),
    })
    if (!response.ok || !response.body) throw new Error('HTTP ' + response.status)
    const parts: Buffer[] = []
    let size = 0
    for await (const chunk of Readable.fromWeb(response.body as never)) {
      size += chunk.length
      if (size > 1024 * 1024) throw new Error('清单过大')
      parts.push(chunk)
    }
    const data = parse(Buffer.concat(parts).toString('utf8'), { maxAliasCount: 0 })
    const version = data?.version
    if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) throw new Error('版本无效')
    const expected = 'https://cdn-zcode.z.ai/zcode/electron/releases/' + version + '/windows-' + deps.arch
      + '/ZCode-' + version + '-win-' + deps.arch + '.exe'
    const file = Array.isArray(data.files) && data.files.find((item: Release) => item?.url === expected)
    if (!file || !Number.isSafeInteger(file.size) || file.size <= 0 || file.size > 1024 ** 3 ||
      typeof file.sha512 !== 'string' || !/^[A-Za-z0-9+/]{86}==$/.test(file.sha512)) throw new Error('安装包信息无效')
    return { version, url: expected, size: file.size, sha512: file.sha512 }
  } catch (error) {
    const reason = error instanceof Error && /^(HTTP \d+|清单过大|版本无效|安装包信息无效)$/.test(error.message)
      ? '（' + error.message + '）' : ''
    throw new Error('无法获取有效的 ZCode 官方稳定版信息' + reason + '，请检查网络或稍后重试。', { cause: error })
  }
}

export async function latestZCodeVersion(overrides: Partial<Dependencies> = {}): Promise<string> {
  const deps = { ...defaults, ...overrides }
  if (!supportsZCodeInstall(deps.platform, deps.arch)) throw new Error('请在 ZCode 客户端中检查更新。')
  return (await stableRelease(deps)).version
}

// Query the desktop binary without opening a GUI. The bundled CLI version
// and the fourth Windows build field do not identify a desktop channel release.
export async function installedZCodeVersion(desktopPath: string): Promise<string> {
  const shell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe')
  const { stdout } = await exec(shell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
    '[System.Diagnostics.FileVersionInfo]::GetVersionInfo($env:DOPI_ZCODE_EXE).ProductVersion'], {
    env: { ...process.env, DOPI_ZCODE_EXE: desktopPath }, windowsHide: true, timeout: 5000, maxBuffer: 4096,
  }).catch(() => ({ stdout: '' }))
  const version = /^(\d+\.\d+\.\d+)(?:\.\d+)?(?:[+-][\w.-]+)?$/.exec(stdout.trim())?.[1]
  if (!version) throw new Error('无法读取 ZCode 桌面版本，请在客户端中检查更新。')
  return version
}

async function download(deps: Dependencies, release: Release, file: string, report: Report) {
  const controller = new AbortController()
  const idle = inactivityTimer(60_000, () => controller.abort())
  let bytes = 0, last = 0
  const total = release.size
  report({ phase: 'downloading', bytes, total })
  try {
    const response = await deps.fetch(release.url, { signal: controller.signal, credentials: 'omit', redirect: 'error' })
      .catch(error => { throw new Error('无法连接 ZCode 官方下载服务器，请检查网络后重试。', { cause: error }) })
    const length = response.headers.get('content-length')
    if (response.status !== 200 || !response.body || (length !== null && Number(length) !== total)) {
      await response.body?.cancel()
      if (!response.ok) throw new Error('下载 ZCode 失败（HTTP ' + response.status + '），请稍后重试。')
      throw new Error('ZCode 安装包大小与官方清单不一致，已停止安装，请重试。')
    }
    const hash = createHash('sha512')
    const meter = new Transform({ transform(chunk: Buffer, _encoding, done) {
      idle.progress()
      bytes += chunk.length
      if (bytes > total) return done(new Error('ZCode 下载内容超出官方清单大小，已停止安装。'))
      hash.update(chunk)
      if (bytes === total || Date.now() - last >= 250) {
        last = Date.now()
        report({ phase: 'downloading', bytes, total })
      }
      done(null, chunk)
    } })
    await pipeline(Readable.fromWeb(response.body as never), meter, fs.createWriteStream(file, { flags: 'wx', mode: 0o600 }),
      { signal: controller.signal })
    report({ phase: 'verifying' })
    if (bytes !== total || hash.digest('base64') !== release.sha512) {
      throw new Error('ZCode 安装包不完整或 SHA-512 校验失败，已停止安装，请重新下载。')
    }
  } catch (error) {
    if (controller.signal.aborted) throw new Error('下载 ZCode 超时，请检查网络后重试。', { cause: error })
    throw error
  } finally {
    idle.clear()
  }
}

/** The shared setup job owns deduplication, window-independent progress and final discovery. */
export async function installZCodeDesktop(report: Report, overrides: Partial<Dependencies> = {}): Promise<void> {
  const deps = { ...defaults, ...overrides }
  if (!supportsZCodeInstall(deps.platform, deps.arch)) throw new Error('ZCode 自动安装支持 Windows x64 和 ARM64。')
  if (await deps.present()) return
  const release = await stableRelease(deps)
  const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'dopi-zcode-install-'))
  const file = path.join(directory, 'ZCode-Setup.exe')
  try {
    await download(deps, release, file, report)
    await deps.verify(file)
    // An installation may have appeared while the large payload was in flight.
    if (await deps.present()) return
    report({ phase: 'installing' })
    await deps.launch(file, ['/S', '/currentuser'])
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOSPC') throw new Error('磁盘空间不足，请清理空间后重试。', { cause: error })
    throw error
  } finally {
    await fs.promises.rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }).catch(() => {})
  }
}
