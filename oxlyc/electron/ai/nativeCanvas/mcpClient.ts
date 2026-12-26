import { canvasTurnScopeToken, CANVAS_ASSISTANT_MCP_PATH, type CanvasAssistantScope } from '../../capabilityCore/canvasAssistantScope';
import { readMcpPort } from '../../capabilityCore/lockfile';
import { postLocalJson, transportTimeoutMs } from '../../capabilityCore/mcpLocalHttp';
import { isRecord, MODERN_VERSION } from '../../capabilityCore/mcpVersions';
import { DRAMA_ANALYSIS_TOOL } from '../../shared/dramaAnalysisTool';
import { DELETE_SUBPROJECTS_TOOL } from '../../shared/deleteSubprojectsTool';
import { canvasFrame, canvasReply, checkLegacyArguments, discoverCanvasVersion, LEGACY_CANVAS_TOOL, type CanvasRequest } from './mcpClientProtocol';

export type CanvasMcpTool = {
  name: string; description?: string; inputSchema: Record<string, unknown>; [LEGACY_CANVAS_TOOL]?: true;
};
export type CanvasMcpResult = {
  content?: Array<{ type: string; text?: string; data?: string; mimeType?: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};
export type CanvasMcpClient = { listTools(): Promise<CanvasMcpTool[]>; callTool(name: string, args: unknown): Promise<CanvasMcpResult> };

export function canvasMcpTimeoutMs(toolName?: string): number {
  if (toolName === DELETE_SUBPROJECTS_TOOL) return 210_000;
  if (toolName === DRAMA_ANALYSIS_TOOL) return 120_000;
  return transportTimeoutMs(toolName, 30_000);
}

/** The token never enters the agent context; only this host calls the restricted endpoint. */
export function createCanvasMcpClient(scope: CanvasAssistantScope, signal: AbortSignal): CanvasMcpClient {
  const port = readMcpPort();
  if (!port) throw new Error('画布工具服务尚未启动，请重启应用');
  const token = canvasTurnScopeToken(scope);
  let sequence = 0;
  const request: CanvasRequest = async (version, method, params = {}, toolName) => {
    signal.throwIfAborted();
    const controller = new AbortController();
    const abort = () => controller.abort(signal.reason);
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, canvasMcpTimeoutMs(toolName));
    signal.addEventListener('abort', abort, { once: true });
    try {
      const id = method === 'notifications/initialized' ? undefined : ++sequence;
      const { headers, payload } = canvasFrame(version, method, params, id, toolName);
      const response = await postLocalJson(port, CANVAS_ASSISTANT_MCP_PATH, token, payload, controller.signal, headers);
      return await canvasReply(response, version, method, id, token);
    } catch (error) {
      signal.throwIfAborted();
      if (timedOut && !toolName) throw new Error('画布工具发现超时，本次未执行。请检查桌面应用后重试。', { cause: error });
      if (timedOut) throw new Error(toolName === 'oxlyc_generate'
        ? '生成工具等待超时；任务可能仍在继续，请先查看画布结果，避免重复提交生成'
        : '画布工具响应超时；操作可能已生效，请先读取画布确认，勿直接重复修改', { cause: error });
      throw error;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
    }
  };
  // Share discovery within this turn, even if a direct call races the directory.
  // A later explicit request may retry discovery. Never retry an operation.
  let negotiation: Promise<string> | undefined;
  const ready = () => negotiation ??= discoverCanvasVersion(request).catch(error => {
    negotiation = undefined;
    throw error;
  });
  return {
    async listTools() {
      const version = await ready();
      const result = await request(version, 'tools/list');
      if (!Array.isArray(result.tools)) throw new Error('画布工具目录无效');
      const tools = result.tools as CanvasMcpTool[];
      if (!tools.length || tools.some(tool => typeof tool?.name !== 'string' || !/^[\w-]+$/.test(tool.name) || !isRecord(tool.inputSchema))
        || new Set(tools.map(tool => tool.name)).size !== tools.length) {
        throw new Error('画布工具目录为空或不兼容');
      }
      return tools.map(tool => {
        const properties = tool.inputSchema.properties;
        return { ...tool, ...(version !== MODERN_VERSION && { [LEGACY_CANVAS_TOOL]: true as const }), inputSchema: { ...tool.inputSchema,
          ...(isRecord(properties)
            ? { properties: Object.fromEntries(Object.entries(properties).filter(([key]) => key !== 'projectId')) } : {}),
          ...(Array.isArray(tool.inputSchema.required) ? { required: tool.inputSchema.required.filter(key => key !== 'projectId') } : {}),
        } };
      });
    },
    async callTool(name, args) {
      if (typeof name !== 'string' || !/^[\w-]+$/.test(name)) throw new Error('画布工具名称无效');
      if (args !== undefined && args !== null && (typeof args !== 'object' || Array.isArray(args))) throw new Error('画布工具参数必须是对象');
      const values: Record<string, unknown> = { ...(args ?? {}) };
      if (values.projectId !== undefined && values.projectId !== scope.projectId) throw new Error('不能操作其他项目');
      if (values.canvasId !== undefined && values.canvasId !== scope.canvasId) throw new Error('不能操作其他画布');
      const version = await ready();
      if (version !== MODERN_VERSION) checkLegacyArguments(name, values);
      const result = await request(version, 'tools/call', { name, arguments: { ...values, projectId: scope.projectId } }, name);
      if (!Array.isArray(result.content) || (result.isError !== undefined && typeof result.isError !== 'boolean')) {
        throw new Error('画布工具回执无效，请核对状态，勿重复提交。');
      }
      // Keep transport metadata out of model-visible receipts and existing relay protocols.
      return { content: result.content, ...(result.isError !== undefined && { isError: result.isError }),
        ...(isRecord(result.structuredContent) && { structuredContent: result.structuredContent }) };
    },
  };
}
