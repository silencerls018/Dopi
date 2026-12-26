import { isRecord, LEGACY_VERSIONS, MODERN_VERSION } from '../../capabilityCore/mcpVersions';

// Preserved by object spread, ignored by JSON and both saved catalog hash formats.
export const LEGACY_CANVAS_TOOL = Symbol('legacyCanvasTool');

const LEGACY_VERSION = LEGACY_VERSIONS[0];
const clientInfo = { name: 'oxlyc-native-canvas', version: '1.0.0' };
type Method = 'server/discover' | 'initialize' | 'notifications/initialized' | 'tools/list' | 'tools/call';
export type CanvasRequest = (version: string, method: Method, params?: Record<string, unknown>,
  toolName?: string) => Promise<Record<string, unknown>>;

export function canvasFrame(version: string, method: Method, params: Record<string, unknown>, id?: number, toolName?: string) {
  const modern = version === MODERN_VERSION;
  const headers: Record<string, string> = { accept: 'application/json, text/event-stream' };
  if (method !== 'initialize') headers['mcp-protocol-version'] = version;
  if (modern) {
    headers['mcp-method'] = method;
    if (toolName) headers['mcp-name'] = toolName;
    params = { ...params, _meta: {
      'io.modelcontextprotocol/protocolVersion': version,
      'io.modelcontextprotocol/clientCapabilities': {},
      'io.modelcontextprotocol/clientInfo': clientInfo,
    } };
  }
  return { headers, payload: { jsonrpc: '2.0', id, method, params } };
}

class LegacyDiscovery extends Error {}

function versions(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(v => typeof v === 'string' && v.length > 0);
}

function onlyLegacySupported(value: unknown) {
  return versions(value) && !value.includes(MODERN_VERSION) && value.includes(LEGACY_VERSION);
}

export async function canvasReply(response: Response, version: string, method: Method, id: number | undefined, token: string) {
  const discovery = method === 'server/discover';
  const connectionError = () => new Error('画布工具连接失败（' + response.status + '）');
  if (!response.ok && !(discovery && (response.status === 400 || response.status === 404))) {
    await response.body?.cancel();
    throw connectionError();
  }
  if (method === 'notifications/initialized') {
    if (response.status !== 202) throw new Error('画布工具未确认初始化');
    return {};
  }
  // Never echo parser excerpts or a bearer token from a faulty endpoint.
  const raw = await response.text();
  let frame: unknown;
  try {
    frame = JSON.parse(raw);
  } catch { /* Reject malformed bodies below, without leaking parser diagnostics. */ }
  if (!isRecord(frame) || frame.jsonrpc !== '2.0' || frame.id !== id || raw.includes(token)
      || (raw.includes('\\u00') && JSON.stringify(frame).includes(token))) {
    throw new Error('画布工具响应与请求不匹配，请先核对当前状态，勿重复提交。');
  }
  if ('error' in frame) {
    const error = frame.error;
    if (!isRecord(error) || 'result' in frame || typeof error.message !== 'string') throw new Error('画布工具协议错误');
    // Only a correlated, explicit discovery rejection can select the legacy path.
    if (discovery && ((error.code === -32601 && (response.ok || response.status === 404))
      || (error.code === -32022 && (response.ok || response.status === 400) && isRecord(error.data)
        && error.data.requested === MODERN_VERSION && onlyLegacySupported(error.data.supported)))) throw new LegacyDiscovery();
    throw new Error(error.message || '画布工具协议错误');
  }
  if (!response.ok) throw connectionError();
  if (!isRecord(frame.result)) throw new Error('画布工具没有返回有效结果');
  if (version === MODERN_VERSION && frame.result.resultType !== 'complete') {
    throw new Error('画布服务没有返回完整结果，请核对状态，勿重复提交。');
  }
  return frame.result;
}

function requireTools(result: Record<string, unknown>) {
  if (!isRecord(result.capabilities) || !isRecord(result.capabilities.tools)) throw new Error('画布服务未提供工具能力');
}

export async function discoverCanvasVersion(request: CanvasRequest): Promise<string> {
  const unsupported = '画布服务协议版本不匹配，请重启应用后重试';
  try {
    const result = await request(MODERN_VERSION, 'server/discover');
    if (versions(result.supportedVersions) && result.supportedVersions.includes(MODERN_VERSION)) {
      requireTools(result);
      return MODERN_VERSION;
    }
    if (!onlyLegacySupported(result.supportedVersions)) throw new Error(unsupported);
  } catch (error) {
    if (!(error instanceof LegacyDiscovery)) throw error;
  }
  const hello = await request(LEGACY_VERSION, 'initialize', { protocolVersion: LEGACY_VERSION, capabilities: {}, clientInfo });
  if (hello.protocolVersion !== LEGACY_VERSION) throw new Error(unsupported);
  requireTools(hello);
  await request(LEGACY_VERSION, 'notifications/initialized');
  return LEGACY_VERSION;
}

// Old Dopi desktops silently ignored extra fields. Do not remove a guard to make a write work.
export function checkLegacyArguments(name: string, values: Record<string, unknown>) {
  if (Object.keys(values).some(key => /^(dryrun|ifrevision)$/.test(key.replace(/[-_\s]/g, '').toLowerCase()))) {
    throw new Error('旧版画布服务不支持 dryRun 或 ifRevision，本次未执行。请保留条件，更新并重启桌面应用。');
  }
  if (name === 'oxlyc_read_canvas' && Object.hasOwn(values, 'context')) {
    throw new Error('旧版画布服务不支持 context，请改用节点 ID 读取，或更新并重启桌面应用。');
  }
}
