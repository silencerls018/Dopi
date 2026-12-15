import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { mcpServerEntry } from '../../capabilityCore/mcpConfig'
import { getSettingsRoot } from '../../settings/settingsRoot'
import { discoverZCodeInstallation } from './zcodeInstallation'

const unsafe = 'ZCode 画布工作区存在异常链接或文件，已停止打开。'
const changed = 'ZCode 画布工具配置已更改，原文件已保留。请在 ZCode 的 MCP 服务器设置中检查 dopi。'

async function checkDirectory(directory: string) {
  const stat = await fs.lstat(directory)
  if (!stat.isDirectory() || stat.isSymbolicLink() || path.relative(directory, await fs.realpath(directory))) {
    throw new Error(unsafe)
  }
}

async function prepare() {
  const root = path.resolve(getSettingsRoot())
  await fs.mkdir(root, { recursive: true, mode: 0o700 })
  await checkDirectory(root)
  const workspace = path.join(root, 'DOPI 画布')
  const folder = path.join(workspace, '.zcode')
  const file = path.join(folder, 'config.json')
  const dopi = mcpServerEntry()
  // Only provision a new workspace. Never restore a server the user removed
  // or enabled/disabled in ZCode, and never write a trust decision.
  const created = await fs.mkdir(workspace, { mode: 0o700 }).then(() => true, error => {
    if (error.code === 'EEXIST') return false
    throw error
  })
  await checkDirectory(workspace)
  if (created) await fs.mkdir(folder, { mode: 0o700 })
  await checkDirectory(folder)
  if (created) {
    const config = { mcp: { servers: { dopi } } }
    await fs.writeFile(file, JSON.stringify(config, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
  }
  const stat = await fs.lstat(file)
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > 1024 * 1024) throw new Error(unsafe)
  const raw = await fs.readFile(file, 'utf8')
  let server
  try { server = JSON.parse(raw)?.mcp?.servers?.dopi } catch { throw new Error(changed) }
  if (server?.command !== dopi.command || !isDeepStrictEqual(server.args, dopi.args)
    || !isDeepStrictEqual(server.env, dopi.env)) throw new Error(changed)
  if (server.enabled === false) throw new Error('dopi 已停用，请在 ZCode 的工作区 MCP 服务器设置中手动启用。')
  return workspace
}

let preparing: Promise<string> | undefined
export function prepareZCodeWorkspace(): Promise<string> {
  return preparing ??= prepare().finally(() => { preparing = undefined })
}

// Start the official desktop app in its own environment, never in CLI/Node
// mode. The only information sent to it is a path to the tools workspace.
const desktopEnv = new Set([
  'PATH', 'PATHEXT', 'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'COMSPEC', 'PROCESSOR_ARCHITECTURE',
  'NUMBER_OF_PROCESSORS', 'HOME', 'HOMEDRIVE', 'HOMEPATH', 'USERNAME', 'USERPROFILE', 'APPDATA',
  'LOCALAPPDATA', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'PROGRAMFILES', 'PROGRAMFILES(X86)', 'PROGRAMDATA',
])

export async function openZCodeWorkspace(): Promise<{ ok: boolean; error?: string }> {
  if (process.platform !== 'win32') return { ok: false, error: '目前仅 Windows 支持直接打开 ZCode 画布工作区。' }
  try {
    const entry = await discoverZCodeInstallation()
    if (!entry) return { ok: false, error: '请先安装 ZCode 桌面版。' }
    const workspace = await prepareZCodeWorkspace()
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => desktopEnv.has(key.toUpperCase())))
    await new Promise<void>((resolve, reject) => {
      const child = spawn(entry.desktopPath, ['--open-workspace', workspace], {
        cwd: path.dirname(entry.desktopPath), env, shell: false, windowsHide: true, detached: true, stdio: 'ignore',
      })
      child.once('error', reject)
      child.once('spawn', () => { child.unref(); resolve() })
    })
    return { ok: true }
  } catch (error) {
    return { ok: false, error: error instanceof Error && !('code' in error) ? error.message
      : '无法打开 ZCode 画布工作区，请检查 ZCode 安装和 DOPI 设置目录权限。' }
  }
}
