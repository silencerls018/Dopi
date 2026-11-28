import { execFile } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { buildNativeAccountEnv } from './nativeAccountNetwork'
import type { NativeNetworkProvider } from './nativeAccountNetworkTypes'

/** Start the vendor's interactive login in a visible console, including paths with shell metacharacters. */
export async function openNativeCliTerminal(executable: string, provider: NativeNetworkProvider, command: string, argument?: 'login') {
  const usage = argument ? `${command} ${argument}` : command
  if (process.platform !== 'win32') return { ok: false, error: `请打开终端运行 ${usage}，完成官方登录后返回检测。` }
  const env = buildNativeAccountEnv(provider)
  delete env.ELECTRON_RUN_AS_NODE
  const shell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  return new Promise<{ ok: boolean; error?: string }>(resolve => {
    execFile(shell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
      "$ErrorActionPreference='Stop'; Start-Process -FilePath $env:DOPI_LOGIN_CLIENT -WindowStyle Normal" + (argument ? " -ArgumentList 'login'" : '')],
    { env: { ...env, DOPI_LOGIN_CLIENT: executable }, cwd: os.homedir(), windowsHide: true, timeout: 15000 },
    error => resolve(error ? { ok: false, error: `无法打开登录窗口，请在终端运行 ${usage}。` } : { ok: true }))
  })
}
