import { execFile } from 'node:child_process'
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
}

function installationPaths(platform: NodeJS.Platform, home: string, env: NodeJS.ProcessEnv) {
  const override = env.OXLYC_ZCODE_DESKTOP_PATH?.trim().replace(/^"|"$/g, '')
  const name = platform === 'win32' ? 'ZCode.exe' : platform === 'darwin' ? 'ZCode.app' : 'zcode'
  if (override) {
    if (!path.isAbsolute(override)) throw new Error('请为 OXLYC_ZCODE_DESKTOP_PATH 指定 ZCode 的完整安装路径。')
    return [path.basename(override).toLowerCase() === name.toLowerCase() ? override : path.join(override, name)]
  }
  if (platform === 'darwin') return [path.join('/Applications', name), path.join(home, 'Applications', name)]
  if (platform === 'win32') {
    const local = env.LOCALAPPDATA || path.join(home, 'AppData', 'Local')
    return [path.join(local, 'Programs'), env.ProgramFiles, env['ProgramFiles(x86)']]
      .filter((root): root is string => !!root && path.isAbsolute(root))
      .map(root => path.join(root, 'ZCode', name))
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
export function resolveZCodeInstallation(options: DiscoveryOptions = {}): ZCodeInstallation | null {
  const env = options.env ?? process.env
  const platform = options.platform ?? process.platform
  let incomplete = false
  for (const desktopPath of installationPaths(platform, options.home ?? os.homedir(), env)) {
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

// The official NSIS installer lets users choose another drive. Read only its
// uninstall key, and never execute a command or uninstall string from the registry.
const registryQuery = [
  '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
  "$key = 'Microsoft\\Windows\\CurrentVersion\\Uninstall\\268ce9e6-a30b-5890-ad18-d4b3ebba5377'",
  "foreach ($root in 'HKCU:\\Software', 'HKLM:\\Software', 'HKLM:\\Software\\WOW6432Node') {",
  '  Get-ItemPropertyValue -LiteralPath (Join-Path $root $key) -Name InstallLocation -ErrorAction SilentlyContinue',
  '}',
].join('\n')

function windowsLocations(): Promise<string[]> {
  const shell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe')
  return new Promise(resolve => {
    execFile(shell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', registryQuery],
      { windowsHide: true, timeout: 5000, encoding: 'utf8', maxBuffer: 32768 },
      (_error, stdout) => resolve(stdout.trim().split(/\r?\n/)))
  })
}

export async function discoverZCodeInstallation(options: DiscoveryOptions = {}): Promise<ZCodeInstallation | null> {
  const standard = resolveZCodeInstallation(options)
  if (standard || (options.platform ?? process.platform) !== 'win32') return standard
  for (const location of await (options.windowsLocations ?? windowsLocations)()) {
    if (!path.isAbsolute(location) || /^[/\\]{2}/.test(location) || !isFile(path.join(location, 'ZCode.exe'))) continue
    return resolveZCodeInstallation({ ...options, env: {
      ...(options.env ?? process.env), OXLYC_ZCODE_DESKTOP_PATH: location,
    } })
  }
  return null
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
