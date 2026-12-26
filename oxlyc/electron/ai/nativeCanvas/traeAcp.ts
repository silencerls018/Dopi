import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isClientFilename, readClientPath } from '../clientDiscovery/clientPaths';
import { isWindowsConsoleExecutable } from '../clientDiscovery/pe';
import { discoverWindowsClientPaths } from '../clientDiscovery/windowsClients';
import type { RpcLaunch } from '../codexAgent/rpcClient';
import { buildNativeAccountEnv } from '../nativeAccountNetwork';
import { AcpRpc, isAcpObject as traeObject, type AcpJson as TraeJson } from './acpRpc';

export { isAcpObject as traeObject, type AcpJson as TraeJson, type AcpFrame as TraeFrame } from './acpRpc';
export type TraeEntry = { hostExe: string };
export const TRAE_INSTALL_MESSAGE = '未找到 TRAE 官方 CLI 2.0；请安装 traecli 并登录有 CLI 权限的企业旗舰账号。SOLO 桌面安装不等于 CLI 已安装。';

export function inspectTraeCliExecutable(file: string): string | null {
  if (!isClientFilename('trae', file) || !isWindowsConsoleExecutable(file)) return null;
  try {
    const resolved = fs.realpathSync(file);
    return isClientFilename('trae', resolved) ? resolved : null;
  } catch { return null; }
}

export async function discoverTraeCanvasEntry(): Promise<TraeEntry | null> {
  if (process.platform !== 'win32' || process.env.OXLYC_TRAE_CLI_PATH) return resolveTraeCanvasEntry();
  const saved = inspectTraeCliExecutable(readClientPath('trae'));
  if (saved) return { hostExe: saved };
  for (const hint of await discoverWindowsClientPaths('trae')) {
    const paths = isClientFilename('trae', hint) ? [hint] : [path.join(hint, 'bin', 'traex.exe'), path.join(hint, 'traex.exe')];
    for (const file of paths) {
      const hostExe = inspectTraeCliExecutable(file);
      if (hostExe) return { hostExe };
    }
  }
  return resolveTraeCanvasEntry();
}

/** Official installer publishes traecli.cmd beside traex.exe. Never launch the SOLO desktop or a shell. */
export function resolveTraeCanvasEntry(env: NodeJS.ProcessEnv = process.env, platform = process.platform): TraeEntry | null {
  const directories = (env.PATH || env.Path || '').split(path.delimiter).filter(Boolean);
  const candidates = [env.OXLYC_TRAE_CLI_PATH,
    ...(platform === 'win32' ? [path.join(env.LOCALAPPDATA || '', 'Programs', 'TraeCLI', 'bin', 'traex.exe'),
      path.join(env.LOCALAPPDATA || '', 'TraeCLI', 'current', 'traex.exe'),
      ...directories.flatMap(directory => ['traex.exe', 'traecli.exe'].map(name => path.join(directory, name)))]
      : [...directories.map(directory => path.join(directory, 'traecli')), path.join(env.HOME || os.homedir(), '.local', 'bin', 'traecli')])];
  for (let candidate of candidates) {
    if (!candidate || !path.isAbsolute(candidate)) continue;
    if (platform === 'win32' && /\.cmd$/i.test(candidate)) candidate = path.join(path.dirname(candidate), 'traex.exe');
    if (!/^(?:traex|traecli|trae-cli)(?:\.exe)?$/i.test(path.basename(candidate))) continue;
    try { if (fs.statSync(candidate).isFile()) return { hostExe: fs.realpathSync(candidate) }; } catch { /* Try the next official location. */ }
  }
  return null;
}

export function safeTraeError(value: unknown): Error {
  const raw = value instanceof Error ? value.message : String(value || '原生请求失败');
  if (/authentication required|not logged in|no trae auth token/i.test(raw)) return new Error('TRAE CLI 尚未登录，请先在官方 traecli 中登录有 CLI 权限的企业旗舰账号');
  const safe = raw.replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/(["']?(?:access_token|refresh_token|accessToken|refreshToken|token|apiKey|authorization)["']?\s*[:=]\s*)["']?[^\s,"'}]+["']?/gi, '$1[redacted]');
  return new Error(safe.startsWith('TRAE') ? safe.slice(0, 1200) : `TRAE：${safe.slice(0, 1200)}`);
}

export class TraeCanvasRpc extends AcpRpc {
  constructor(bin: string, cwd: string, args: string[], env: NodeJS.ProcessEnv, launch?: RpcLaunch) {
    super(bin, cwd, args, env, 'TRAE CLI', safeTraeError, launch);
  }
}

export { acpAbortable as traeAbortable } from './acpRpc';
export function traeConfig(session: TraeJson, category: 'model' | 'effort' | 'mode'): TraeJson | undefined {
  const names = category === 'effort' ? ['effort', 'reasoning_effort', 'thought_level'] : [category];
  return Array.isArray(session.configOptions) ? session.configOptions.find(value => traeObject(value)
    && (names.includes(String(value.id)) || names.includes(String(value.category)))) : undefined;
}
export function traeOptions(config: TraeJson | undefined): Array<{ value: string; name: string }> {
  return Array.isArray(config?.options) ? config.options.flatMap(option => {
    if (!traeObject(option)) return [];
    if (Array.isArray(option.options)) return traeOptions(option);
    return typeof option.value === 'string' ? [{ value: option.value, name: typeof option.name === 'string' ? option.name : option.value }] : [];
  }) : [];
}
export const initializeTrae = (rpc: TraeCanvasRpc) => rpc.request('initialize', { protocolVersion: 1,
  clientCapabilities: {}, clientInfo: { name: 'oxlyc-native-canvas', version: '1.0.0' } });
export function assertTraeCapabilities(initialized: TraeJson, restoring = false) {
  const caps = traeObject(initialized.agentCapabilities) ? initialized.agentCapabilities : {};
  if (initialized.protocolVersion !== 1 || !traeObject(caps.mcpCapabilities) || caps.mcpCapabilities.http !== true
    || !traeObject(caps.promptCapabilities) || caps.promptCapabilities.embeddedContext !== true) {
    throw new Error('请更新 TRAE 官方 CLI：当前版本缺少 ACP HTTP 画布工具或 Skill 上下文能力');
  }
  if (restoring && caps.loadSession !== true) throw new Error('此 TRAE CLI 不支持恢复会话，原记录已保留');
}

/** Verified with official 0.214.1 `features list`. Neither --ignore-user-config nor --no-daemon works for ACP.
 * Do not alter TRAE_HOME or copy auth. Global extension servers are disabled individually after config/read. */
export function traeIsolationArgs(): string[] {
  return ['-c', 'notify=[]', '-c', 'project_doc_max_bytes=0', '-c', 'web_search="disabled"',
    '-c', 'sandbox_workspace_write.network_access=false', '-c', 'check_for_update_on_startup=false',
    ...['hooks', 'plugins', 'apps', 'memories', 'browser_use', 'browser_use_external', 'computer_use', 'image_generation',
      'in_app_browser', 'multi_agent', 'multi_agent_v2', 'skill_search', 'skill_mcp_dependency_install', 'unbounded_connection_retries']
      .flatMap(feature => ['--disable', feature]), '--enable', 'skip_host_skill_discovery'];
}
export type TraeMetadata = { models: TraeJson[]; configArgs: string[]; defaultModel?: string };
/** Official app-server APIs only. account/read is a status API; no authentication storage is opened by this adapter. */
export async function readTraeMetadata(entry: TraeEntry, cwd: string, options: {
  signal?: AbortSignal; launch?: RpcLaunch; timeoutMs?: number; force?: boolean; env?: NodeJS.ProcessEnv;
} = {}): Promise<TraeMetadata> {
  options.signal?.throwIfAborted();
  const rpc = new TraeCanvasRpc(entry.hostExe, cwd, [...traeIsolationArgs(), 'app-server', '--stdio'],
    options.env || buildNativeAccountEnv('trae'), options.launch);
  const stop = () => rpc.close(options.signal?.reason instanceof Error ? options.signal.reason : new Error('已停止'));
  if (options.signal?.aborted) stop(); else options.signal?.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(() => rpc.close(new Error('读取 TRAE CLI 登录或模型超时，请检查账号和代理设置')), options.timeoutMs ?? 45_000);
  rpc.onFrame = frame => { if (frame.method && frame.id !== undefined) rpc.respondError(frame.id, 'Metadata probe cannot execute tools'); };
  try {
    await rpc.request('initialize', { clientInfo: { name: 'oxlyc-native-canvas-metadata', version: '1.0.0' }, capabilities: {} });
    rpc.notify('initialized', {});
    const account = await rpc.request('account/read', { refreshToken: false });
    // A cached/static catalog and an initialized process do not demonstrate a signed-in enterprise account.
    if (!traeObject(account.account) || account.account.type !== 'trae') throw safeTraeError('Authentication required');
    const response = await rpc.request('config/read', { includeLayers: false, cwd });
    if (!traeObject(response.config)) throw new Error('TRAE 未返回有效配置，无法隔离画布工具');
    const configArgs: string[] = [];
    const servers = response.config.mcp_servers;
    if (servers !== undefined && !traeObject(servers)) throw new Error('TRAE MCP 配置不兼容，未启动画布任务');
    for (const name of Object.keys(servers || {}).sort()) configArgs.push('-c', `mcp_servers.${JSON.stringify(name)}.enabled=false`);
    const models: TraeJson[] = [], cursors = new Set<string>(); let cursor: string | undefined;
    do {
      const page = await rpc.request('model/list', { includeHidden: false, limit: 100, forceRefresh: !!options.force, ...(cursor ? { cursor } : {}) });
      if (!Array.isArray(page.data)) throw new Error('TRAE 未提供可用模型目录');
      models.push(...page.data.filter(traeObject));
      cursor = typeof page.nextCursor === 'string' && page.nextCursor ? page.nextCursor : undefined;
      if (cursor && (cursors.has(cursor) || cursors.size >= 20)) throw new Error('TRAE 模型分页返回了重复游标');
      if (cursor) cursors.add(cursor);
    } while (cursor);
    options.signal?.throwIfAborted();
    return { models, configArgs, ...(typeof response.config.model === 'string' ? { defaultModel: response.config.model } : {}) };
  } finally { clearTimeout(timer); options.signal?.removeEventListener('abort', stop); rpc.close(); await rpc.stopped; }
}
