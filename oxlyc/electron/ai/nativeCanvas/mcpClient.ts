import { canvasTurnScopeToken, CANVAS_ASSISTANT_MCP_PATH, type CanvasAssistantScope } from '../../capabilityCore/canvasAssistantScope';
import { readMcpPort } from '../../capabilityCore/lockfile';
import { DRAMA_ANALYSIS_TOOL } from '../../shared/dramaAnalysisTool';
import { DELETE_SUBPROJECTS_TOOL } from '../../shared/deleteSubprojectsTool';

export type CanvasMcpTool = { name: string; description?: string; inputSchema: Record<string, unknown> };
export type CanvasMcpResult = { content?: Array<{ type: string; text?: string; data?: string; mimeType?: string }>; isError?: boolean };
export type CanvasMcpClient = { listTools(): Promise<CanvasMcpTool[]>; callTool(name: string, args: unknown): Promise<CanvasMcpResult> };

export function canvasMcpTimeoutMs(toolName?: string): number {
  if (toolName === DELETE_SUBPROJECTS_TOOL) return 210_000;
  if (toolName === DRAMA_ANALYSIS_TOOL) return 120_000;
  if (toolName !== 'oxlyc_generate') return 30_000;
  // generateOnProject waits for confirmation, vendor submission and polling in
  // one request. Respect its configurable polling window, including slow queues.
  const configuredPoll = Number(process.env.OXLYC_POLL_TIMEOUT_MS);
  const pollMs = Number.isFinite(configuredPoll) && configuredPoll > 0 ? configuredPoll : 300_000;
  return Math.min(2_147_483_647, Math.max(15 * 60_000, pollMs + 5 * 60_000));
}

/** The token never enters the agent context; only this host calls the restricted endpoint. */
export function createCanvasMcpClient(scope: CanvasAssistantScope, signal: AbortSignal): CanvasMcpClient {
  const port = readMcpPort();
  if (!port) throw new Error('画布工具服务尚未启动，请重启应用');
  const token = canvasTurnScopeToken(scope);
  let sequence = 0;
  const request = async (method: string, params: unknown = {}, toolName?: string): Promise<Record<string, unknown>> => {
    signal.throwIfAborted();
    const controller = new AbortController();
    const abort = () => controller.abort(signal.reason);
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, canvasMcpTimeoutMs(toolName));
    signal.addEventListener('abort', abort, { once: true });
    try {
      const response = await fetch(`http://127.0.0.1:${port}${CANVAS_ASSISTANT_MCP_PATH}`, {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: ++sequence, method, params }), signal: controller.signal,
      });
      if (!response.ok) throw new Error(`画布工具连接失败（${response.status}）`);
      const data = await response.json() as { result?: Record<string, unknown>; error?: { message?: string } };
      if (data.error || !data.result) throw new Error(data.error?.message || '画布工具没有返回有效结果');
      return data.result;
    } catch (error) {
      if (timedOut && !signal.aborted) throw new Error(toolName === 'oxlyc_generate'
        ? '生成工具等待超时；任务可能仍在继续，请先查看画布结果，避免重复提交生成'
        : '画布工具响应超时；操作可能已生效，请先读取画布确认，勿直接重复修改', { cause: error });
      throw error;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
    }
  };
  return {
    async listTools() {
      await request('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'oxlyc-native-canvas', version: '1.0.0' } });
      const result = await request('tools/list');
      if (!Array.isArray(result.tools)) throw new Error('画布工具目录无效');
      const tools = result.tools as CanvasMcpTool[];
      if (!tools.length || tools.some(tool => !tool || !/^[\w-]+$/.test(tool.name) || !tool.inputSchema)) {
        throw new Error('画布工具目录为空或不兼容');
      }
      return tools.map(tool => {
        const properties = tool.inputSchema.properties;
        return { ...tool, inputSchema: { ...tool.inputSchema,
          ...(properties && typeof properties === 'object' && !Array.isArray(properties)
            ? { properties: Object.fromEntries(Object.entries(properties).filter(([key]) => key !== 'projectId')) } : {}),
          ...(Array.isArray(tool.inputSchema.required) ? { required: tool.inputSchema.required.filter(key => key !== 'projectId') } : {}),
        } };
      });
    },
    async callTool(name, args) {
      if (args !== undefined && args !== null && (typeof args !== 'object' || Array.isArray(args))) throw new Error('画布工具参数必须是对象');
      const values = (args || {}) as Record<string, unknown>;
      if (values.projectId !== undefined && values.projectId !== scope.projectId) throw new Error('不能操作其他项目');
      if (values.canvasId !== undefined && values.canvasId !== scope.canvasId) throw new Error('不能操作其他画布');
      return await request('tools/call', { name, arguments: { ...values, projectId: scope.projectId } }, name) as CanvasMcpResult;
    },
  };
}
