import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildNativeAccountEnv } from '../nativeAccountNetwork'
import { readOfficialCliFile } from '../nativeCliRelease'

// Same release channels as https://antigravity.google/cli/install.ps1 and install.sh.
// Read only the version. The installed CLI owns all download and verification steps.
function releaseChannel() {
  const platform = os.platform()
  const arch = os.arch()
  if (!['win32', 'darwin', 'linux'].includes(platform) || (arch !== 'x64' && arch !== 'arm64')) {
    throw new Error('当前系统或处理器不支持 Antigravity CLI 官方更新。')
  }
  const musl = platform === 'linux' && existsSync(arch === 'arm64' ? '/lib/libc.musl-aarch64.so.1' : '/lib/libc.musl-x86_64.so.1')
  return [platform === 'win32' ? 'windows' : platform, arch === 'x64' ? 'amd64' : 'arm64'].join('_') + (musl ? '_musl' : '')
}

export async function latestAgyVersion(): Promise<string> {
  const channel = releaseChannel()
  const url = 'https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/' + channel + '.json'
  let version: unknown
  try {
    const bytes = await readOfficialCliFile('antigravity', url, 64 * 1024)
    version = JSON.parse(bytes.toString('utf8'))?.version
  } catch {
    throw new Error('无法读取 Antigravity CLI 官方版本信息，请检查网络或代理设置。')
  }
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Antigravity CLI 官方版本号无效，请稍后重试。')
  return version
}

/** Explicit updates only. The caller rechecks the selected executable's version afterwards. */
export async function updateAgyCli(hostExe: string): Promise<void> {
  if (!path.isAbsolute(hostExe) || !/^agy(?:\.exe)?$/i.test(path.basename(hostExe))) {
    throw new Error('未找到有效的 Antigravity CLI 更新入口，请重新检测。')
  }
  // Do not pass API keys or Electron/Node startup hooks to the updater.
  const base = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    /^(?:PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|SYSTEMDRIVE|HOME|HOMEDRIVE|HOMEPATH|USERPROFILE|LOCALAPPDATA|APPDATA|TEMP|TMP|TMPDIR|LANG|LC_\w+|XDG_\w+|SSL_CERT_(FILE|DIR))$/i.test(name)))
  const env = buildNativeAccountEnv('antigravity', base)
  await new Promise<void>((resolve, reject) => {
    const failed = () => reject(new Error('Antigravity CLI 更新失败，请检查网络、代理和安装目录的写入权限。'))
    try {
      const child = spawn(hostExe, ['update'], {
        cwd: path.dirname(hostExe), env, stdio: 'ignore', shell: false, windowsHide: true,
        timeout: 15 * 60_000, killSignal: 'SIGKILL',
      })
      child.once('error', failed)
      child.once('close', (code, signal) => {
        if (signal) reject(new Error('Antigravity CLI 更新超时或被中断，请重新检测版本。'))
        else if (code === 0) resolve()
        else failed()
      })
    } catch { failed() }
  })
}
