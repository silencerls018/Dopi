// 能力核 · MCP HTTP server（StreamableHTTP 传输；Phase 4 oxlyc 工具桥）。
//
// 让 Hermes（以及其它支持 HTTP MCP 的客户端）通过 127.0.0.1 连接 oxlyc 能力核：
//  `mcp_servers.oxlyc: { url: http://127.0.0.1:<port>/mcp, headers: {Authorization: Bearer <token>} }`
// Hermes 的 MCP client（tools/mcp_tool.py，streamablehttp_client）在 gateway 启动时
// discover 该 server 的工具 → 注册成 `mcp-oxlyc` toolset → 生成区 agent 即可调
// `mcp__oxlyc__oxlyc_add_nodes` / `mcp__oxlyc__oxlyc_create_image_node` 等画布工具。
//
// 权限模型（与 createHermesGateway 同一套）：画布创建/填写/修改自动执行（免费可撤），
// 真正生成（花钱）走应用内确认卡。付费确认在 oxlyc 主进程（confirmSpend → 渲染层实时卡），
// 令牌只由真人点确认后铸（红队不变量不破）。Hermes 侧不再需要自己的工具审批。
//
// 传输实现：MCP StreamableHTTP 的最小无状态子集（POST /mcp，JSON-RPC 单帧请求/响应）。
// 只实现协议层 createMcpProtocol 需要的帧交换；不实现 SSE 流式响应——oxlyc 画布工具
// 都是请求-响应型，单帧 JSON 响应对 Hermes SDK 完全兼容（SDK 对 application/json 响应
// 按单帧处理，无流式订阅需求）。鉴权：Bearer token（与 RPC server 同源 security）。
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { InvalidRequestEncodingError, readRequestBody, RequestTooLargeError } from '../http/readRequestBody'
import { createMcpProtocol } from './mcpProtocol'
import { isModernRequest, modernResult } from './mcpVersions'
import { httpError, httpFrameStatus, validateHttpFrame, type HttpMcpMessage } from './mcpHttpBinding'
import { invokeDesktopRpc, transportTimeoutMs, validLocalRequest } from './mcpLocalHttp'
import { diagnostic } from './mcpErrors'
import { withCanvasDirectory } from '../ai/nativeCanvas/canvasDirectory'
import { runWorkspace } from './workspace/run'
import { WORKSPACE_METHOD } from '../shared/canvasWorkspace'
import { deliverCanvasFile } from './deliverCanvasFile'
import { processCanvasVideo } from './processCanvasVideo'
import { CANVAS_DELIVER_FILE_METHOD, CANVAS_PROCESS_VIDEO_METHOD } from '../shared/assistantFiles'
import { hermesDirectoryOptions, canvasAssistantAllowsFile } from './canvasAssistantScope'
import type { CanvasMcpTool, CanvasMcpResult } from '../ai/nativeCanvas/mcpClient'
import { dispatch } from './dispatcher'
import { createHermesGateway } from './gateway'
import { readLiveInstance, writeMcpPort } from './lockfile'
import { verifyToken } from './security'
import { CANVAS_ASSISTANT_MCP_PATH, verifyCanvasScopeToken, scopedCanvasParams, observeCanvasAssistantCall, canvasAssistantHasAttachmentTools, canvasAssistantAllowsDramaAnalysis } from './canvasAssistantScope'
import { CANVAS_ASSISTANT_METHODS } from '../shared/canvasAssistant'
import { loadCanvasCreativeSkill } from './canvasCreativeSkills'
import { CANVAS_BOT_MCP_PATH, DRAMA_BOT_MCP_PATH, invokeProjectDrama, verifyBotCanvasToken, verifyBotDramaToken } from './dramaProjectBridge'
import { DRAMA_ANALYSIS_METHOD } from '../shared/dramaAnalysisTool'
import { ASSET_PROMPT_REWRITE_METHOD } from '../shared/assetPromptRewriteTool'
import { SCENE_BLOCKING_METHOD } from '../shared/sceneBlockingTool'
import { BOT_SHOT_METHOD } from '../bots/shotBlockingTool'
import { assertCanvasAssistantAction, canvasAssistantAcceptsShotPreview, presentCanvasWritingChoice, resolveCanvasRequest } from './canvasAssistantScope'
import { CANVAS_INTENT_METHOD } from '../shared/canvasRequestIntent'
import { shotReceiptPreview } from './shotReceiptPreview'
import { readCanvasChatAttachment } from './canvasAttachmentReader'
import { installCanvasSkillAttachment } from './canvasSkillInstaller'
import { handleLibtvMcpRequest, LIBTV_MCP_LOCAL_PATH } from '../catalog/libtvMcpProxy'

const MCP_PATH = '/mcp'

// MCP HTTP server 固定端口：角色 Profile 的 config.yaml 里写死这个稳定端点，
// 不再依赖 app 运行时的动态随机端口（见 registerOxlycMcpForRoleProfile）。
// 端口被占用时自动回退到下一个空闲端口，并把实际端口持久化供非 app 场景读取。
export const MCP_FIXED_PORT = 49152
export const MCP_PORT_MAX_TRIES = 50

export type McpHttpServerHandle = {
  port: number
  close: () => Promise<void>
}

function bearerToken(req: http.IncomingMessage): string {
  const header = req.headers.authorization || ''
  const match = /^Bearer\s+(.+)$/i.exec(Array.isArray(header) ? header[0] : header)
  return match ? match[1].trim() : ''
}

/** 进程内调能力核：GUI 开着→转发 RPC（实时 + 应用内确认卡）；关着→进程内 dispatch（Hermes 网关）。 */
async function invoke(method: string, params: Record<string, unknown>): Promise<unknown> {
  const instance = readLiveInstance()
  if (instance) return invokeDesktopRpc(instance, method, params, true)
  // app 关着 → 进程内 dispatch，用 Hermes 专用网关：免费画布操作直放行、付费只认 env 逃生口。
  return dispatch(method, params, {
    runTask: async (...args) => (await import('../runtime')).runTask(...args),
    fetchTaskResult: async (...args) => (await import('../runtime')).fetchTaskResult(...args),
    makeGateway: createHermesGateway,
  })
}

/**
 * 启动 MCP HTTP server（StreamableHTTP 子集），监听 127.0.0.1 固定端口。
 * 优先使用 MCP_FIXED_PORT，若被占用则顺序回退到下一个空闲端口，并把实际端口
 * 持久化到固定路径（writeMcpPort），供未运行 app 的角色同步场景读取稳定端点。
 * 由主程序的 startCapabilityCore 启动，复用桌面进程当前的代理设置和 RPC token。
 */
export async function startMcpHttpServer(): Promise<McpHttpServerHandle> {
  let currentTries = 0
  return new Promise((resolve, reject) => {
    const startAt = (port: number) => {
      const server = http.createServer((req, res) => {
        res.setHeader('cache-control', 'no-store')
        if (!validLocalRequest(req)) {
          httpError(res, 403, { code: -32600, message: 'Forbidden origin or host' })
          return
        }
        // Upstream SSE and long generations must not occupy the local canvas protocol's serial queue.
        if (req.url === LIBTV_MCP_LOCAL_PATH) {
          void handleLibtvMcpRequest(req, res)
          return
        }
        // The HTTP protocol is stateless. Give each request its own response collector;
        // a long generation or disconnected client must not block reads or another agent.
        // Canvas writes retain their gateway CAS/target guards and per-turn lease checks.
        void handleMcpRequest(req, res)
      })
      server.on('error', (err: NodeJS.ErrnoException) => {
        // Windows can reserve a block of ephemeral ports and report EACCES.
        const unavailable = err.code === 'EADDRINUSE' || (process.platform === 'win32' && err.code === 'EACCES')
        if (unavailable && currentTries < MCP_PORT_MAX_TRIES) {
          // 端口被占用 → 回退到下一个空闲端口重试。
          currentTries += 1
          startAt(MCP_FIXED_PORT + currentTries)
          return
        }
        reject(err)
      })
      server.listen(port, '127.0.0.1', () => {
        const address = server.address() as AddressInfo
        writeMcpPort(address.port)
        resolve({
          port: address.port,
          close: () =>
            new Promise<void>((resolveClose) => {
              server.close(() => resolveClose())
            }),
        })
      })
    }
    startAt(MCP_FIXED_PORT)
  })
}

/** 处理单个 MCP HTTP 请求（鉴权 → 解析 → 协议层 → 回单帧）。 */
async function handleMcpRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
): Promise<void> {
  // This endpoint is restartable on a fixed port. Closing each HTTP connection
  // prevents clients from reusing a pooled socket that belonged to the previous
  // server instance and seeing a one-off ECONNRESET after an app restart.
  res.setHeader('connection', 'close')
  let id: unknown
  try {
    if (![MCP_PATH, CANVAS_ASSISTANT_MCP_PATH, DRAMA_BOT_MCP_PATH, CANVAS_BOT_MCP_PATH].includes(req.url || '')) {
      httpError(res, 404, { code: -32601, message: 'MCP endpoint not found' })
      return
    }
    if (req.method !== 'POST') {
      res.setHeader('allow', 'POST')
      httpError(res, 405, { code: -32600, message: 'Only POST is supported' })
      return
    }
    const canvasScope = req.url === CANVAS_ASSISTANT_MCP_PATH ? verifyCanvasScopeToken(bearerToken(req)) : null
    const botProject = req.url === DRAMA_BOT_MCP_PATH ? verifyBotDramaToken(bearerToken(req)) : null
    const canvasProject = req.url === CANVAS_BOT_MCP_PATH ? verifyBotCanvasToken(bearerToken(req)) : null
    if (!(canvasScope || botProject || canvasProject || (req.url === MCP_PATH && verifyToken(bearerToken(req))))) {
      res.setHeader('www-authenticate', 'Bearer')
      httpError(res, 401, { code: -32001, message: 'Unauthorized' })
      return
    }
    if (req.headers['content-type']?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
      httpError(res, 415, { code: -32600, message: 'Expected application/json' })
      return
    }
    const raw = await readRequestBody(req, { replyOnOverflow: true, strictUtf8: true })
    let message: unknown
    try {
      message = JSON.parse(raw)
    } catch {
      httpError(res, 400, { code: -32700, message: 'Parse error' })
      return
    }
    const msg = message as HttpMcpMessage
    id = msg?.id
    const invalid = validateHttpFrame(req, message)
    if (invalid) {
      httpError(res, invalid.code === -32601 ? 404 : 400, invalid, id)
      return
    }
    let protocol: ReturnType<typeof createMcpProtocol>
    if (canvasProject) protocol = createMcpProtocol({
      send: () => {}, isAppOpen: () => Boolean(readLiveInstance()),
      projectCanvasTools: true, boundProjectId: canvasProject,
      allowedMethods: ['project.list', 'models.list', 'canvas.read', 'canvas.addNodes', 'canvas.addAssetGroups',
        'canvas.connect', 'canvas.setPrompt', 'canvas.deleteNodes', 'canvas.edit', 'canvas.control', 'canvas.manageScenes',
        'generate', 'crew.work', 'crew.source', 'crew.submit', 'crew.status', 'crew.retry'],
      invoke: async (method, params) => {
        if (method !== 'project.list') return invoke(method, { ...params, projectId: canvasProject })
        const { projects, activeProjectId } = await invoke(method, {}) as { projects: { id: string }[]; activeProjectId: string | null }
        return { projects: projects.filter(project => project.id === canvasProject), activeProjectId: activeProjectId === canvasProject ? canvasProject : null }
      },
    })
    else if (botProject) protocol = createMcpProtocol({
      send: () => {}, isAppOpen: () => true, allowedMethods: [DRAMA_ANALYSIS_METHOD, ASSET_PROMPT_REWRITE_METHOD, SCENE_BLOCKING_METHOD, BOT_SHOT_METHOD],
      projectDramaAnalysis: true, projectBotShots: true,
      shotPreview:(args,value)=>shotReceiptPreview(botProject,args,value),
      invoke: (method, params) => {
        if (method !== BOT_SHOT_METHOD) return invokeProjectDrama(botProject, method, params)
        if (params.projectId !== undefined && params.projectId !== botProject) throw new Error('只能操作本次 BOT 会话绑定的项目。')
        return invoke(method, { projectId: botProject, request: params.request })
      },
    })
    else if (canvasScope) protocol = createMcpProtocol({
      send: () => {}, isAppOpen: () => Boolean(readLiveInstance()),
      allowedMethods: CANVAS_ASSISTANT_METHODS,
      nativeCanvasOverview: true,
      canvasCreativeSkills: true,
      projectDramaAnalysis: canvasAssistantAllowsDramaAnalysis(canvasScope),
      canvasAttachments: canvasAssistantHasAttachmentTools(canvasScope),
      canvasWorkspace: canvasAssistantAllowsFile(canvasScope, WORKSPACE_METHOD),
      canvasFileDelivery: canvasAssistantAllowsFile(canvasScope),
      canvasVideoProcessing: canvasAssistantAllowsFile(canvasScope, CANVAS_PROCESS_VIDEO_METHOD),
      canvasTaskAuthorization: true,
      hermesCanvasReceipts: canvasScope.attachmentReader === 'hermes',
      shotPreview:async(args,value)=>{
        if (!canvasAssistantAcceptsShotPreview(canvasScope)) return
        const image=await shotReceiptPreview(canvasScope.projectId,args,value)
        return canvasAssistantAcceptsShotPreview(canvasScope) ? image : undefined
      },
      invoke: (method, params) => {
        const scoped = scopedCanvasParams(canvasScope, method, { ...params, canvasIntentCheck: true })
        return observeCanvasAssistantCall(canvasScope, method, scoped, async () => {
          if (method === CANVAS_INTENT_METHOD) return resolveCanvasRequest(scoped)
          assertCanvasAssistantAction(scoped, method)
          if (method === WORKSPACE_METHOD) return runWorkspace(scoped)
          if (method === CANVAS_DELIVER_FILE_METHOD) return deliverCanvasFile(scoped)
          if (method === CANVAS_PROCESS_VIDEO_METHOD) return processCanvasVideo(scoped)
          if ([DRAMA_ANALYSIS_METHOD, ASSET_PROMPT_REWRITE_METHOD, SCENE_BLOCKING_METHOD].includes(method)) {
            return presentCanvasWritingChoice(scoped, method, await invokeProjectDrama(canvasScope.projectId, method, scoped, true))
          }
          return method === 'canvas.skill' ? loadCanvasCreativeSkill(scoped)
            : method === 'canvas.attachment' ? readCanvasChatAttachment(scoped)
              : method === 'canvas.installSkill' ? installCanvasSkillAttachment(scoped) : invoke(method, scoped)
        })
      },
    })
    else protocol = createMcpProtocol({
      send: () => {}, isAppOpen: () => Boolean(readLiveInstance()), projectCanvasTools: true, invoke,
    })
    // MCP notifications (notably notifications/initialized) have no response.
    // Waiting for one holds the serial queue and prevents tools/list from running.
    if (msg.id === undefined) {
      protocol.handleIncoming(msg)
      res.writeHead(202)
      res.end()
      return
    }

    const modern = isModernRequest(msg)
    const directory = canvasScope?.attachmentReader === 'hermes' && canvasScope.toolDirectory
    let frame: ProtocolReply
    if (directory && (msg.method === 'tools/list' || msg.method === 'tools/call')) {
      // Use the same scoped protocol for discovery and execution, including its receipts and spend checks.
      const request = async (method: string, params?: Record<string, unknown>) => {
        const scopedParams = modern ? { ...params, _meta: msg.params?._meta } : params
        const reply = await protocolReply(protocol, { jsonrpc: '2.0', id: msg.id, method, params: scopedParams }, res)
        if (reply.error) throw new Error(reply.error.message)
        return reply.result
      }
      const client = withCanvasDirectory({
        listTools: async () => (await request('tools/list')).tools as CanvasMcpTool[],
        callTool: async (name, args) => await request('tools/call', { name, arguments: args }) as CanvasMcpResult,
      }, hermesDirectoryOptions(canvasScope))
      const result = msg.method === 'tools/list' ? { tools: await client.listTools() }
        : await client.callTool(String(msg.params?.name || ''), msg.params?.arguments || {})
      frame = { jsonrpc: '2.0', id: msg.id, result: modern ? modernResult(msg.method, result) : result }
    } else {
      frame = await protocolReply(protocol, msg, res)
      if (directory && (msg.method === 'initialize' || msg.method === 'server/discover') && frame.result) {
        frame.result.instructions = '用 oxlyc_canvas_directory 查询参数，用 oxlyc_canvas_run 执行。blocked 表示本次未执行，按回执核对范围或参数再调用。awaiting_user 表示请结束本轮，等待选择卡回复。'
      }
    }

    if (res.destroyed) return
    const body = JSON.stringify(frame)
    res.writeHead(httpFrameStatus(frame.error?.code, modern), { 'content-type': 'application/json' })
    res.end(body)
  } catch (error) {
    if (error instanceof RequestTooLargeError) {
      httpError(res, 413, { code: -32600, message: '请求体超过 8 MiB，请分批提交。' })
      return
    }
    if (error instanceof InvalidRequestEncodingError) {
      httpError(res, 400, { code: -32700, message: error.message })
      return
    }
    httpError(res, 500, { code: -32603, message: diagnostic(error) }, id)
  }
}

type ProtocolReply = { jsonrpc: string; id: unknown; result: Record<string, unknown>; error?: { code: number; message: string } }

function protocolReply(protocol: ReturnType<typeof createMcpProtocol>, message: HttpMcpMessage, res: http.ServerResponse): Promise<ProtocolReply> {
  return new Promise<ProtocolReply>((resolveFrame, rejectFrame) => {
    const cleanup = () => {
      clearTimeout(timer)
      res.off('close', disconnected)
      protocol.collectResponse(null)
    }
    const disconnected = () => {
      cleanup()
      rejectFrame(new Error('MCP 客户端已断开'))
    }
    const timer = setTimeout(() => {
      cleanup()
      rejectFrame(new Error('MCP 请求处理超时。操作可能已生效，请先核对结果，勿重复提交。'))
    }, transportTimeoutMs(message.params?.name))
    if (res.destroyed) return disconnected()
    res.once('close', disconnected)
    protocol.collectResponse((f) => {
      cleanup()
      resolveFrame(f as ProtocolReply)
    })
    try {
      protocol.handleIncoming(message)
    } catch (error) {
      cleanup()
      rejectFrame(error)
    }
  })
}
