import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { hardenedFetch } from '../hardenedFetch'
import { renameSyncWithRetry } from '../jsonFile'
import { getSettingsRoot } from '../settings/settingsRoot'
import { runMediaProcess } from './mediaCliProcess'

export const UPDREAM_VERSION = '0.2.0'
export const UPDREAM_BASE_URL = 'https://www.updream.cn/api'
export const updreamRoot = () => path.join(getSettingsRoot(), 'updream')

// Pinned to https://boss.hdslb.com/updream/cli/0.2.0/SHA256SUMS
const releases: Record<string, { file: string; sha256: string }> = {
  win32_x64: {
    file: 'updream-windows-amd64.exe',
    sha256: 'dea79bcefd31355c1f3b5a092feae9a315e13050b46ef6604aa82e30ef520832',
  },
  darwin_x64: {
    file: 'updream-darwin-amd64',
    sha256: '35f038e3f52913b2c02973757fae6832e5c00b31964cf6062aef3b5d376a3d93',
  },
  darwin_arm64: {
    file: 'updream-darwin-arm64',
    sha256: '311ef1fced59b44006235c616939117539077cc81da96bf6cae90bf3199bbb53',
  },
}

const release = () => releases[process.platform + '_' + process.arch]
const name = process.platform === 'win32' ? 'updream.exe' : 'updream'
const managedBinary = () => path.join(updreamRoot(), 'cli-' + UPDREAM_VERSION, name)

/** No inherited credentials, test lanes, proxy-to-alternate-backend or global CLI defaults. */
export function updreamEnv(): NodeJS.ProcessEnv {
  const profile = path.join(updreamRoot(), 'profile')
  fs.mkdirSync(profile, { recursive: true })
  const env: NodeJS.ProcessEnv = {
    HOME: profile, USERPROFILE: profile, APPDATA: profile, LOCALAPPDATA: profile,
    NODE_USE_SYSTEM_CA: '1', UPDREAM_BASE_URL,
  }
  for (const key of ['SYSTEMROOT', 'WINDIR', 'SYSTEMDRIVE', 'COMSPEC', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'LC_ALL', 'PATH']) {
    if (process.env[key]) env[key] = process.env[key]
  }
  return env
}

let checked: { fingerprint: string; valid: Promise<boolean> } | undefined
async function verified(binary: string): Promise<boolean> {
  const info = await fs.promises.lstat(binary)
  if (!info.isFile()) return false
  const fingerprint = JSON.stringify([binary, info.ino, info.size, info.mtimeMs, info.ctimeMs])
  if (checked?.fingerprint === fingerprint) return checked.valid
  const valid = (async () => {
    const hash = createHash('sha256')
    for await (const chunk of fs.createReadStream(binary)) hash.update(chunk)
    return hash.digest('hex') === release().sha256
  })()
  checked = { fingerprint, valid }
  try { return await valid } catch (error) {
    if (checked?.valid === valid) checked = undefined
    throw error
  }
}

/** Recognize the official tutorial's default install location only after verifying the binary. */
export async function updreamInstallation() {
  if (!release()) throw new Error('Updream 官方组件目前支持 Windows x64 和 macOS Intel、Apple 芯片。')
  const existing = process.platform === 'win32' ? path.join(os.homedir(), 'bin', name) : '/usr/local/bin/updream'
  for (const binary of [managedBinary(), existing]) {
    if (!fs.existsSync(binary)) continue
    const valid = await verified(binary)
    return { binary, version: valid ? UPDREAM_VERSION : '', needsUpdate: !valid }
  }
  return null
}

let pending: Promise<void> | undefined
export function installUpdream(): Promise<void> {
  if (!pending) pending = install().finally(() => { pending = undefined })
  return pending
}

async function install() {
  const target = release()
  if (!target) throw new Error('当前系统没有已验证的 Updream 安装包。')
  const binary = managedBinary()
  const parent = path.dirname(binary)
  fs.mkdirSync(parent, { recursive: true })
  const candidate = fs.mkdtempSync(path.join(parent, 'stage-'))
  try {
    const download = await hardenedFetch('https://boss.hdslb.com/updream/cli/' + UPDREAM_VERSION + '/' + target.file, {
      timeoutMs: 180_000, maxBytes: 180 * 1024 * 1024, allowRedirect: false,
    })
    if (createHash('sha256').update(download.bytes).digest('hex') !== target.sha256) {
      throw new Error('Updream 组件校验失败，请检查下载网络并重新安装。')
    }
    const file = path.join(candidate, name)
    await fs.promises.writeFile(file, download.bytes, { mode: 0o755, flag: 'wx' })
    const check = await runMediaProcess(file, ['--version'], { cwd: candidate, env: updreamEnv(), timeoutMs: 15_000 })
    if (check.code !== 0 || check.stdout.trim() !== 'updream-cli ' + UPDREAM_VERSION) {
      throw new Error('Updream 组件版本验证失败，请重新安装。')
    }
    renameSyncWithRetry(file, binary)
    checked = undefined
  } finally {
    await fs.promises.rm(candidate, { force: true, recursive: true }).catch(() => {})
  }
}
