import type { CodexRpc } from '../codexAgent/rpcClient';

export type NativeCanvasThreadConfig = {
  mcp_servers: Record<string, { enabled: false }>;
  plugins: Record<string, { enabled: false }>;
};

function table(value: unknown): Record<string, unknown> {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('本机 Codex 返回了不兼容的扩展配置，无法隔离画布会话');
  return value as Record<string, unknown>;
}

/** Empty config tables MERGE with global settings. Disable each effective entry explicitly.
 * This reads the public config API, returns only names and false flags, and never writes user config.
 * Use the returned object on both thread/start and thread/resume, before starting a model turn.
 */
export async function resolveNativeCanvasThreadConfig(rpc: Pick<CodexRpc, 'request'>, cwd: string, timeoutMs = 15_000): Promise<NativeCanvasThreadConfig> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const response = await Promise.race([
      rpc.request('config/read', { includeLayers: false, cwd }),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('读取本机 Codex 隔离配置超时，请重试')), timeoutMs);
      }),
    ]);
    if (!response.config || typeof response.config !== 'object' || Array.isArray(response.config)) {
      throw new Error('无法读取本机 Codex 配置，未启动画布任务');
    }
    const config = response.config as Record<string, unknown>;
    const disabled = (value: unknown) => Object.fromEntries(Object.keys(table(value)).map(name => [name, { enabled: false as const }]));
    // Nested tables preserve server/plugin names containing dots, @ signs, or quotes as literal keys.
    return { mcp_servers: disabled(config.mcp_servers), plugins: disabled(config.plugins) };
  } finally { clearTimeout(timer); }
}
