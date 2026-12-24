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
import { readRequestBody as readBody } from '../http/readRequestBody'
import { createMcpProtocol } from './mcpProtocol'
import { withCanvasDirectory } from '../ai/nativeCanvas/canvasDirectory'
import { deliverCanvasFile } from './deliverCanvasFile'
import { CANVAS_DELIVER_FILE_METHOD } from '../shared/assistantFiles'
import { hermesDirectoryOptions, canvasAssistantAllowsFile } from './canvasAssistantScope'
import type { CanvasMcpTool, CanvasMcpResult } from '../ai/nativeCanvas/mcpClient'
import { dispatch } from './dispatcher'
import { createHermesGateway } from './gateway'
import { readLiveInstance, writeMcpPort } from './lockfile'
import { runTask, fetchTaskResult } from '../runtime'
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
// 生成/视频轮询最坏约 5-6 分钟，这里给足（与 mcpStdioServer 的 transportTimeoutMs 同口径）。
const REQUEST_TIMEOUT_MS = 360_000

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
  if (instance) {
    // app 开着 → 走 oxlyc 自身 RPC（rpcServer 的 makeGateway 按项目前台状态选渲染层/混合网关，
    // 应用内确认卡照常弹；Hermes 网关的「免费直放行」语义由调用方通过 dispatch 参数注入，
    // 见 mcpHttpServer 的 dispatch 入口——app 开着时这里走 RPC，由 renderer 确认卡兜底付费）。
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
    try {
      const res = await fetch(`http://127.0.0.1:${instance.port}/rpc`, {
        method: 'POST',
        // 带 Hermes 工具桥标识：rpcServer 据此用 Hermes 网关（免费画布操作直放行、付费走确认卡）。
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${instance.token}`,
          'x-hermes-oxlyc-tools': '1',
        },
        body: JSON.stringify({ method, params }),
        signal: controller.signal,
      })
      const body = (await res.json()) as { ok?: boolean; error?: string; result?: unknown }
      if (!body.ok) throw new Error(body.error || `RPC ${res.status}`)
      return body.result
    } finally {
      clearTimeout(timer)
    }
  }
  // app 关着 → 进程内 dispatch，用 Hermes 专用网关：免费画布操作直放行、付费只认 env 逃生口。
  return dispatch(method, params, { runTask, fetchTaskResult, makeGateway: createHermesGateway })
}

/**
 * 启动 MCP HTTP server（StreamableHTTP 子集），监听 127.0.0.1 固定端口。
 * 优先使用 MCP_FIXED_PORT，若被占用则顺序回退到下一个空闲端口，并把实际端口
 * 持久化到固定路径（writeMcpPort），供未运行 app 的角色同步场景读取稳定端点。
 * 由主程序的 startCapabilityCore 启动，复用桌面进程当前的代理设置和 RPC token。
 */
export async function startMcpHttpServer(): Promise<McpHttpServerHandle> {
  const makeProtocol = () => createMcpProtocol({
    projectCanvasTools: true,
    send: () => {
      // 服务端→客户端请求（elicitation）不在此传输实现——画布/生成工具在 GUI 场景
      // 全部走应用内确认卡（isAppOpen 恒 true），不走 elicitation。
    },
    invoke,
    isAppOpen: () => Boolean(readLiveInstance()),
  })

  let currentTries = 0
  return new Promise((resolve, reject) => {
    const startAt = (port: number) => {
      const server = http.createServer((req, res) => {
        // Upstream SSE and long generations must not occupy the local canvas protocol's serial queue.
        if (req.url === LIBTV_MCP_LOCAL_PATH) {
          void handleLibtvMcpRequest(req, res)
          return
        }
        // The HTTP protocol is stateless. Give each request its own response collector;
        // a long generation or disconnected client must not block reads or another agent.
        // Canvas writes retain their gateway CAS/target guards and per-turn lease checks.
        void handleMcpRequest(req, res, makeProtocol())
      })
      server.on('error', (err) => {
        if (err && 'code' in err && (err as { code?: string }).code === 'EADDRINUSE' && currentTries < MCP_PORT_MAX_TRIES) {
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
  protocol: ReturnType<typeof createMcpProtocol>,
): Promise<void> {
  // This endpoint is restartable on a fixed port. Closing each HTTP connection
  // prevents clients from reusing a pooled socket that belonged to the previous
  // server instance and seeing a one-off ECONNRESET after an app restart.
  res.setHeader('connection', 'close')
  try {
    const canvasScope = req.url === CANVAS_ASSISTANT_MCP_PATH ? verifyCanvasScopeToken(bearerToken(req)) : null
    const botProject = req.url === DRAMA_BOT_MCP_PATH ? verifyBotDramaToken(bearerToken(req)) : null
    const canvasProject = req.url === CANVAS_BOT_MCP_PATH ? verifyBotCanvasToken(bearerToken(req)) : null
    if (req.method !== 'POST' || ![MCP_PATH, CANVAS_ASSISTANT_MCP_PATH, DRAMA_BOT_MCP_PATH, CANVAS_BOT_MCP_PATH].includes(req.url || '')) {
      res.writeHead(404, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32601, message: `Not Found: ${req.method} ${req.url}` } }))
      return
    }
    if (!(canvasScope || botProject || canvasProject || (req.url === MCP_PATH && verifyToken(bearerToken(req))))) {
      res.writeHead(401, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32001, message: 'Unauthorized' } }))
      return
    }
    if (canvasProject) protocol = createMcpProtocol({
      send: () => {}, isAppOpen: () => Boolean(readLiveInstance()),
      projectCanvasTools: true, boundProjectId: canvasProject,
      allowedMethods: ['project.list', 'models.list', 'canvas.read', 'canvas.addNodes', 'canvas.addAssetGroups',
        'canvas.connect', 'canvas.setPrompt', 'canvas.deleteNodes', 'canvas.edit', 'canvas.control', 'canvas.manageScenes',
        'canvas.ask', 'generate', 'crew.work', 'crew.source', 'crew.submit', 'crew.status', 'crew.retry'],
      invoke: async (method, params) => {
        if (method !== 'project.list') return invoke(method, { ...params, projectId: canvasProject })
        const { projects, activeProjectId } = await invoke(method, {}) as { projects: { id: string }[]; activeProjectId: string | null }
        return { projects: projects.filter(project => project.id === canvasProject), activeProjectId: activeProjectId === canvasProject ? canvasProject : null }
      },
    })
    if (botProject) protocol = createMcpProtocol({
      send: () => {}, isAppOpen: () => true, allowedMethods: [DRAMA_ANALYSIS_METHOD, ASSET_PROMPT_REWRITE_METHOD, SCENE_BLOCKING_METHOD, BOT_SHOT_METHOD],
      projectDramaAnalysis: true, projectBotShots: true,
      shotPreview:(args,value)=>shotReceiptPreview(botProject,args,value),
      invoke: (method, params) => {
        if (method !== BOT_SHOT_METHOD) return invokeProjectDrama(botProject, method, params)
        if (params.projectId !== undefined && params.projectId !== botProject) throw new Error('只能操作本次 BOT 会话绑定的项目。')
        return invoke(method, { projectId: botProject, request: params.request })
      },
    })
    if (canvasScope) protocol = createMcpProtocol({
      send: () => {}, isAppOpen: () => Boolean(readLiveInstance()),
      allowedMethods: CANVAS_ASSISTANT_METHODS,
      nativeCanvasOverview: true,
      canvasCreativeSkills: true,
      projectDramaAnalysis: canvasAssistantAllowsDramaAnalysis(canvasScope),
      canvasAttachments: canvasAssistantHasAttachmentTools(canvasScope),
      canvasFileDelivery: canvasAssistantAllowsFile(canvasScope),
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
          if (method === CANVAS_DELIVER_FILE_METHOD) return deliverCanvasFile(scoped)
          if ([DRAMA_ANALYSIS_METHOD, ASSET_PROMPT_REWRITE_METHOD, SCENE_BLOCKING_METHOD].includes(method)) {
            return presentCanvasWritingChoice(scoped, method, await invokeProjectDrama(canvasScope.projectId, method, scoped, true))
          }
          return method === 'canvas.skill' ? loadCanvasCreativeSkill(scoped)
            : method === 'canvas.attachment' ? readCanvasChatAttachment(scoped)
              : method === 'canvas.installSkill' ? installCanvasSkillAttachment(scoped) : invoke(method, scoped)
        })
      },
    })
    const raw = await readBody(req)
    let message: unknown
    try {
      message = JSON.parse(raw || '{}')
    } catch {
      res.writeHead(400, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32700, message: 'Parse error' } }))
      return
    }
    const msg = message as { jsonrpc?: string; id?: unknown; method?: string; params?: Record<string, unknown> }
    // MCP notifications (notably notifications/initialized) have no response.
    // Waiting for one holds the serial queue and prevents tools/list from running.
    if (msg && typeof msg === 'object' && msg.jsonrpc === '2.0' && msg.id === undefined && typeof msg.method === 'string') {
      protocol.handleIncoming(msg)
      res.writeHead(202)
      res.end()
      return
    }

    const directory = canvasScope?.attachmentReader === 'hermes' && canvasScope.toolDirectory
    let frame: ProtocolReply
    if (directory && (msg.method === 'tools/list' || msg.method === 'tools/call')) {
      // Use the same scoped protocol for discovery and execution, including its receipts and spend checks.
      const request = async (method: string, params?: Record<string, unknown>) => {
        const reply = await protocolReply(protocol, { jsonrpc: '2.0', id: msg.id, method, params })
        if (reply.error) throw new Error(reply.error.message)
        return reply.result
      }
      const client = withCanvasDirectory({
        listTools: async () => (await request('tools/list')).tools as CanvasMcpTool[],
        callTool: async (name, args) => await request('tools/call', { name, arguments: args }) as CanvasMcpResult,
      }, hermesDirectoryOptions(canvasScope))
      const result = msg.method === 'tools/list' ? { tools: await client.listTools() }
        : await client.callTool(String(msg.params?.name || ''), msg.params?.arguments || {})
      frame = { jsonrpc: '2.0', id: msg.id, result }
    } else {
      frame = await protocolReply(protocol, msg)
      if (directory && msg.method === 'initialize' && frame.result) {
        frame.result.instructions = '用 oxlyc_canvas_directory 查询参数，用 oxlyc_canvas_run 执行。blocked 表示本次未执行，按回执核对范围或参数再调用。awaiting_user 表示请结束本轮，等待选择卡回复。'
      }
    }

    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(frame))
  } catch (error) {
    res.writeHead(500, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32603, message: error instanceof Error ? error.message : String(error) } }))
  }
}

type ProtocolReply = { jsonrpc: string; id: unknown; result: Record<string, unknown>; error?: { message: string } }

function protocolReply(protocol: ReturnType<typeof createMcpProtocol>, message: Parameters<typeof protocol.handleIncoming>[0]): Promise<ProtocolReply> {
  return new Promise<ProtocolReply>((resolveFrame, rejectFrame) => {
    const timer = setTimeout(() => {
      protocol.collectResponse(null)
      rejectFrame(new Error('MCP 请求处理超时'))
    }, REQUEST_TIMEOUT_MS)
    protocol.collectResponse((f) => {
      clearTimeout(timer)
      protocol.collectResponse(null)
      resolveFrame(f as ProtocolReply)
    })
    try {
      protocol.handleIncoming(message)
    } catch (error) {
      clearTimeout(timer)
      protocol.collectResponse(null)
      rejectFrame(error)
    }
  })
}
