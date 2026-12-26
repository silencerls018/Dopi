import { readClientPath, isClientFilename } from '../clientDiscovery/clientPaths'
import { discoverWindowsClientPaths } from '../clientDiscovery/windowsClients'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { nodeRuntimeEnvironment, resolveNodeRuntime } from '../../runtime/nodeRuntime'

export type ZCodeInstallation = {
  desktopPath: string
  command: string
  args: string[]
  env: NodeJS.ProcessEnv
}

type DiscoveryOptions = {
  env?: NodeJS.ProcessEnv; home?: string; platform?: NodeJS.Platform
  windowsLocations?: () => Promise<string[]>
  force?: boolean
}

function installationPaths(platform: NodeJS.Platform, home: string, env: NodeJS.ProcessEnv, discovered: string[]) {
  const override = env.OXLYC_ZCODE_DESKTOP_PATH?.trim().replace(/^"|"$/g, '')
  const name = platform === 'win32' ? 'ZCode.exe' : platform === 'darwin' ? 'ZCode.app' : 'zcode'
  if (override) {
    if (!path.isAbsolute(override)) throw new Error('请为 OXLYC_ZCODE_DESKTOP_PATH 指定 ZCode 的完整安装路径。')
    return [path.basename(override).toLowerCase() === name.toLowerCase() ? override : path.join(override, name)]
  }
  if (platform === 'darwin') return [path.join('/Applications', name), path.join(home, 'Applications', name)]
  if (platform === 'win32') {
    const local = env.LOCALAPPDATA || path.join(home, 'AppData', 'Local')
    const standard = [path.join(local, 'Programs'), env.ProgramFiles, env['ProgramFiles(x86)']]
      .filter((root): root is string => !!root && path.isAbsolute(root))
      .map(root => path.join(root, 'ZCode', name))
    const selected = env === process.env ? readClientPath('zcode') : ''
    const candidates = discovered.filter(file => path.isAbsolute(file) && !/^[/\\]{2}/.test(file))
      .map(file => path.basename(file).toLowerCase() === 'zcode.exe' ? file : path.join(file, name))
    return [selected, ...candidates, ...standard].filter(Boolean)
  }
  return [path.join('/opt/ZCode', name), path.join('/opt/zcode', name)]
}

function isFile(file: string) {
  try { return fs.statSync(file).isFile() } catch { return false }
}

// Keep OS paths, network settings and native config locations. Do not forward
// provider secrets or Node preload hooks from the application that launched DOPI.
const allowedEnv = new Set([
  'PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'SYSTEMDRIVE', 'PROCESSOR_ARCHITECTURE', 'NUMBER_OF_PROCESSORS',
  'HOME', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'USERNAME', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'TMPDIR', 'LANG',
  'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'ALL_PROXY', 'NODE_EXTRA_CA_CERTS', 'ZCODE_HTTP_PROXY', 'ZCODE_NO_PROXY',
  'ZCODE_AGENT_CA_CERT', 'ZCODE_DATA_BASE_DIR', 'ZCODE_STORAGE_DIR', 'ZCODE_LOG_DIR', 'ZCODE_SESSION_DB_PATH',
  'ZCODE_PERSONAL_PROVIDER_CONFIG_FILE', 'ZCODE_BUILTIN_PROVIDER_CONFIG_FILE',
])

/** Locate the desktop distribution's own CLI. Opening preferences never starts ZCode or reads login data. */
export function resolveZCodeInstallation(options: DiscoveryOptions = {}, discovered: string[] = []): ZCodeInstallation | null {
  const env = options.env ?? process.env
  const platform = options.platform ?? process.platform
  let incomplete = false
  for (const desktopPath of installationPaths(platform, options.home ?? os.homedir(), env, discovered)) {
    const mac = platform === 'darwin'
    if (!isFile(mac ? path.join(desktopPath, 'Contents/MacOS/ZCode') : desktopPath)) continue
    const resources = mac ? path.join(desktopPath, 'Contents/Resources') : path.join(path.dirname(desktopPath), 'resources')
    const cli = path.join(resources, 'glm/zcode.cjs')
    const builtin = path.join(resources, 'config/provider/zcode-builtin.json')
    if (!isFile(cli) || !isFile(builtin)) {
      incomplete = true
      continue
    }
    // Packaged DOPI uses its integrity-checked Node runtime. The ZCode desktop
    // launcher's bundled provider file is outside the CLI's source-tree search path.
    const childEnv = Object.fromEntries(Object.entries(env).filter(([key]) =>
      allowedEnv.has(key.toUpperCase()) || /^(LC_|XDG_)/i.test(key)))
    childEnv.ZCODE_BUILTIN_PROVIDER_CONFIG_FILE ||= builtin
    return {
      desktopPath,
      command: process.versions.electron ? resolveNodeRuntime() : process.execPath,
      args: [cli, 'app-server', '--stdio'],
      env: process.versions.electron ? nodeRuntimeEnvironment(childEnv) : childEnv,
    }
  }
  if (incomplete) throw Object.assign(new Error('ZCode 桌面版缺少随附的命令行组件或模型配置，请更新或修复 ZCode。'), { installed: true })
  if (env.OXLYC_ZCODE_DESKTOP_PATH?.trim()) throw new Error('未在 OXLYC_ZCODE_DESKTOP_PATH 指定的位置找到 ZCode 桌面版。')
  return null
}

export function inspectZCodeExecutable(file: string): string | null {
  if (!isClientFilename('zcode', file) || !isFile(file)) return null
  const resources = path.join(path.dirname(file), 'resources')
  return isFile(path.join(resources, 'glm/zcode.cjs')) && isFile(path.join(resources, 'config/provider/zcode-builtin.json')) ? file : null
}

export async function discoverZCodeInstallation(options: DiscoveryOptions = {}): Promise<ZCodeInstallation | null> {
  const env = options.env ?? process.env
  if ((options.platform ?? process.platform) !== 'win32' || env.OXLYC_ZCODE_DESKTOP_PATH?.trim()) {
    return resolveZCodeInstallation(options)
  }
  if (env === process.env && inspectZCodeExecutable(readClientPath('zcode'))) return resolveZCodeInstallation(options)
  const candidates = await (options.windowsLocations?.() ?? discoverWindowsClientPaths('zcode', options.force)).catch(() => [])
  return resolveZCodeInstallation(options, candidates)
}

/** The desktop launcher passes the user's relocated data directory to the CLI.
 * Do the same only when connecting, without opening the provider or login files. */
export async function resolveZCodeRuntime(options: DiscoveryOptions = {}): Promise<ZCodeInstallation | null> {
  const entry = await discoverZCodeInstallation(options)
  if (!entry || entry.env.ZCODE_DATA_BASE_DIR) return entry
  const bootstrap = path.join(options.home ?? os.homedir(), '.zcode', 'v2', 'setting.json')
  try {
    const settings = JSON.parse(await fs.promises.readFile(bootstrap, 'utf8'))
    const directory = typeof settings?.dataBaseDir === 'string' ? settings.dataBaseDir.trim() : ''
    if (path.isAbsolute(directory)) entry.env.ZCODE_DATA_BASE_DIR = directory
  } catch {
    // Like the desktop launcher, use the default location when no bootstrap value exists.
  }
  return entry
}
