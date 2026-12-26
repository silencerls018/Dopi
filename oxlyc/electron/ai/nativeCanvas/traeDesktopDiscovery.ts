import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readClientPath, isClientFilename } from '../clientDiscovery/clientPaths';
import { discoverWindowsClientPaths, localWindowsPath } from '../clientDiscovery/windowsClients';
import { TRAE_CN_DESKTOP_RELEASE } from '../../shared/canvasClientSetup';

type TraeDesktopInstallation = {
  exePath: string; resourcesPath: string; appRoot: string; version: string;
};
export type TraeDesktopEntry = TraeDesktopInstallation & {
  chatModulePath: string; wsModulePath: string;
};
export class TraeDesktopDiscoveryError extends Error {
  constructor(message: string, readonly code: 'invalid-override' | 'unsupported-version' | 'incomplete-installation',
    readonly installed: boolean, readonly version?: string) { super(message); this.name = 'TraeDesktopDiscoveryError'; }
}
export type TraeDesktopDiscoveryOptions = {
  env?: NodeJS.ProcessEnv; home?: string; platform?: NodeJS.Platform; candidates?: string[]; force?: boolean;
  /** Test/host injection for read-only process and installation metadata. No application execution. */
  queryWindowsPaths?: () => Promise<string[]>;
};
const SUPPORTED_VERSION = TRAE_CN_DESKTOP_RELEASE.version;
const executableName = 'Trae CN.exe';
const isFile = (value: string) => { try { return fs.statSync(value).isFile(); } catch { return false; } };
const normalize = (value: string) => value.trim().replace(/,\s*-?\d+$/, '').replace(/^"|"$/g, '').trim();
function json(file: string): Record<string, unknown> | null {
  try {
    if (!fs.statSync(file).isFile() || fs.statSync(file).size > 2 * 1024 * 1024) return null;
    const value: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch { return null; }
}
function executableAt(candidate: string): string | null {
  const value = normalize(candidate);
  if (!path.isAbsolute(value) || value.includes('\0')) return null;
  // Registry DisplayIcon may reference an uninstaller/icon; only the known CN executable beside it is used.
  let directory = false; try { directory = fs.statSync(value).isDirectory(); } catch { /* A DisplayIcon can be stale. */ }
  const possible = path.basename(value).toLowerCase() === executableName.toLowerCase() ? value
    : directory || !path.extname(value) ? path.join(value, executableName) : path.join(path.dirname(value), executableName);
  try { return isFile(possible) ? fs.realpathSync(possible) : null; } catch { return null; }
}
function inspect(candidate: string): TraeDesktopInstallation | null {
  const exePath = executableAt(candidate);
  if (!exePath || path.basename(exePath).toLowerCase() !== executableName.toLowerCase()) return null;
  const resourcesPath = path.join(path.dirname(exePath), 'resources'), appRoot = path.join(resourcesPath, 'app');
  const pkg = json(path.join(appRoot, 'package.json')), product = json(path.join(appRoot, 'product.json'));
  // package.version and product.version are the VS Code base version, NOT the TRAE app version.
  if (pkg?.name !== 'Trae CN' || product?.applicationName !== 'trae-cn' || product.dataFolderName !== '.trae-cn') return null;
  const version = typeof product.appVersion === 'string' ? product.appVersion : '';
  return { exePath, resourcesPath, appRoot, version };
}

function requireBridgeEntry(installation: TraeDesktopInstallation | null): TraeDesktopEntry | null {
  if (!installation) return null;
  const { appRoot, version } = installation;
  if (version !== SUPPORTED_VERSION) throw new TraeDesktopDiscoveryError(
    `检测到 TRAE CN ${version || '未知版本'}；当前仅验证过 ${SUPPORTED_VERSION}，暂不能使用此版本的桌面画布连接。`, 'unsupported-version', true, version || undefined);
  const chatModulePath = path.join(appRoot, 'node_modules', '@byted-icube', 'ai-modules-chat', 'dist', 'index.mjs');
  const wsModulePath = path.join(appRoot, 'node_modules', 'ws');
  const ws = json(path.join(wsModulePath, 'package.json'));
  if (!isFile(chatModulePath) || ws?.name !== 'ws' || !isFile(path.join(wsModulePath, 'index.js'))) {
    throw new TraeDesktopDiscoveryError('TRAE CN 安装缺少已验证的聊天或 WebSocket 模块，请修复官方客户端安装。', 'incomplete-installation', true, version);
  }
  return { ...installation, chatModulePath, wsModulePath };
}
function standardCandidates(env: NodeJS.ProcessEnv, home: string): string[] {
  return [path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'Programs', 'Trae CN', executableName),
    ...[env.ProgramFiles, env['ProgramFiles(x86)']].filter((value): value is string => !!value)
      .map(root => path.join(root, 'Trae CN', executableName))];
}

/** Pure filesystem discovery: reads program metadata only, never imports modules or opens user/auth data. */
function resolveTraeDesktopInstallation(options: TraeDesktopDiscoveryOptions): TraeDesktopInstallation | null {
  if ((options.platform || process.platform) !== 'win32') return null;
  const env = options.env || process.env, home = options.home || os.homedir();
  if (env.OXLYC_TRAE_DESKTOP_PATH?.trim()) {
    const explicit = normalize(env.OXLYC_TRAE_DESKTOP_PATH);
    const entry = path.basename(explicit).toLowerCase() === executableName.toLowerCase() ? inspect(explicit) : null;
    if (!entry) throw new TraeDesktopDiscoveryError('OXLYC_TRAE_DESKTOP_PATH 未指向有效的 TRAE CN.exe 安装；不会改用其他客户端。', 'invalid-override', false);
    return entry;
  }
  const selected = env === process.env ? readClientPath('traedesktop') : '';
  for (const candidate of [selected, ...(options.candidates || []), ...standardCandidates(env, home)]) {
    const entry = inspect(candidate); if (entry) return entry;
  }
  return null;
}

export function resolveTraeDesktopEntry(options: TraeDesktopDiscoveryOptions = {}): TraeDesktopEntry | null {
  return requireBridgeEntry(resolveTraeDesktopInstallation(options));
}

export function inspectTraeDesktopExecutable(file: string): string | null {
  return isClientFilename('traedesktop', file) ? inspect(file)?.exePath ?? null : null;
}

/** Includes running installations and uninstall registry paths, so custom drives need no drive-letter guesses. */
export async function discoverTraeDesktopInstallation(options: TraeDesktopDiscoveryOptions = {}): Promise<TraeDesktopInstallation | null> {
  if ((options.platform || process.platform) !== 'win32') return null;
  if ((options.env || process.env).OXLYC_TRAE_DESKTOP_PATH?.trim()) return resolveTraeDesktopInstallation(options);
  const saved = !options.env || options.env === process.env ? readClientPath('traedesktop') : '';
  if (saved && !options.force) {
    const selected = inspect(saved);
    if (selected) return selected;
  }
  let discovered: string[] = [];
  try { discovered = await (options.queryWindowsPaths || (() => discoverWindowsClientPaths('traedesktop', !!options.force)))(); }
  catch { /* Discovery failure does not hide a valid standard installation. */ }
  const env = options.env || process.env;
  const fromPath = (env.PATH || env.Path || '').split(';').map(normalize).filter(localWindowsPath)
    .map(dir => path.join(dir, executableName));
  return resolveTraeDesktopInstallation({ ...options, candidates: [...(options.candidates || []), ...discovered, ...fromPath] });
}

export async function discoverTraeDesktopEntry(options: TraeDesktopDiscoveryOptions = {}): Promise<TraeDesktopEntry | null> {
  return requireBridgeEntry(await discoverTraeDesktopInstallation(options));
}
