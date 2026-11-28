// Official Hermes 0.22 capability settings. Keep this narrower than the chat RPC
// bridge: capability configuration must not acquire session/tool execution.
const METHODS = new Set([
  'connectors.list', 'connectors.catalog', 'connectors.accounts', 'connectors.tools',
  'connectors.policy.get', 'connectors.policy.set', 'connectors.accounts.remove',
  'connectors.accounts.rename', 'connectors.connect', 'connectors.operation.status',
  'connectors.operation.wake', 'connection.respond', 'mcp.servers.set_api_key',
  'mcp.servers.list', 'mcp.servers.status',
  'plugins.manage', 'plugins.catalog.lookup',
]);

export const isCapabilityRpcMethod = (method: string): boolean => METHODS.has(method);

export function capabilityRpcRequest(profile: string, value: unknown) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(profile)) throw new Error('BOT Profile 名称无效');
  const request = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const method = String(request.method || '');
  if (!METHODS.has(method)) throw new Error('该 Hermes RPC 不属于 BOT 能力配置范围');
  const params = request.params && typeof request.params === 'object' && !Array.isArray(request.params)
    ? request.params as Record<string, unknown> : {};
  if (params.profile !== undefined && params.profile !== profile) throw new Error('能力配置不能切换到其他 BOT Profile');
  const timeoutMs = typeof request.timeoutMs === 'number' && Number.isFinite(request.timeoutMs)
    ? Math.max(1_000, Math.min(120_000, request.timeoutMs)) : 45_000;
  return { method, params: { ...params, profile }, timeoutMs };
}
