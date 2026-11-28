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
import { session } from 'electron'
import { createMcpProtocol } from './mcpProtocol'
import { dispatch } from './dispatcher'
import { createHermesGateway } from './gateway'
import { readLiveInstance, writeMcpPort } from './lockfile'
import { runTask, fetchTaskResult } from '../runtime'
import { verifyToken } from './security'
import { CANVAS_ASSISTANT_MCP_PATH, verifyCanvasScopeToken, scopedCanvasParams, observeCanvasAssistantCall, canvasAssistantHasAttachmentTools, canvasAssistantAllowsDramaAnalysis } from './canvasAssistantScope'
import { CANVAS_ASSISTANT_METHODS } from '../shared/canvasAssistant'
import { loadCanvasCreativeSkill } from './canvasCreativeSkills'
import { DRAMA_BOT_MCP_PATH, invokeProjectDrama, verifyBotDramaToken } from './dramaProjectBridge'
import { DRAMA_ANALYSIS_METHOD } from '../shared/dramaAnalysisTool'
import { assertCanvasAssistantAction } from './canvasAssistantScope'
import { readCanvasChatAttachment } from './canvasAttachmentReader'
import { installCanvasSkillAttachment } from './canvasSkillInstaller'
import { applySystemProxy } from '../systemProxy'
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
 * main.ts 在 GUI whenReady 后调用（与 startCapabilityCore 并列）。Bearer token 与 RPC server 同源。
 */
export async function startMcpHttpServer(): Promise<McpHttpServerHandle> {
  // 和主 app 一致设代理（vendor fetch 在代理环境才通）；失败直连兜底，不崩。
  try {
    await applySystemProxy(session.defaultSession)
  } catch {
    /* 代理设失败 → 直连兜底 */
  }

  const makeProtocol = () => createMcpProtocol({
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
    if (req.method !== 'POST' || (req.url !== MCP_PATH && req.url !== CANVAS_ASSISTANT_MCP_PATH && req.url !== DRAMA_BOT_MCP_PATH)) {
      res.writeHead(404, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32601, message: `Not Found: ${req.method} ${req.url}` } }))
      return
    }
    if (!(canvasScope || botProject || (req.url === MCP_PATH && verifyToken(bearerToken(req))))) {
      res.writeHead(401, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32001, message: 'Unauthorized' } }))
      return
    }
    if (botProject) protocol = createMcpProtocol({
      send: () => {}, isAppOpen: () => true, allowedMethods: [DRAMA_ANALYSIS_METHOD], projectDramaAnalysis: true,
      invoke: (method, params) => invokeProjectDrama(botProject, method, params),
    })
    if (canvasScope) protocol = createMcpProtocol({
      send: () => {}, isAppOpen: () => Boolean(readLiveInstance()),
      allowedMethods: CANVAS_ASSISTANT_METHODS,
      nativeCanvasOverview: true,
      canvasCreativeSkills: true,
      projectDramaAnalysis: canvasAssistantAllowsDramaAnalysis(canvasScope),
      canvasAttachments: canvasAssistantHasAttachmentTools(canvasScope),
      canvasTaskAuthorization: true,
      invoke: (method, params) => {
        const scoped = scopedCanvasParams(canvasScope, method, params)
        assertCanvasAssistantAction(scoped, method)
        if (method === DRAMA_ANALYSIS_METHOD) {
          return observeCanvasAssistantCall(canvasScope, method, scoped, () => invokeProjectDrama(canvasScope.projectId, method, scoped))
        }
        return observeCanvasAssistantCall(canvasScope, method, scoped, () => method === 'canvas.skill' ? loadCanvasCreativeSkill(scoped)
          : method === 'canvas.attachment' ? readCanvasChatAttachment(scoped)
            : method === 'canvas.installSkill' ? installCanvasSkillAttachment(scoped) : invoke(method, scoped))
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

    // 等协议层回响应帧：set collector → handleIncoming → 收帧 → 回 HTTP。
    const frame = await new Promise<unknown>((resolveFrame, rejectFrame) => {
      const timer = setTimeout(() => {
        protocol.collectResponse(null)
        rejectFrame(new Error('MCP 请求处理超时'))
      }, REQUEST_TIMEOUT_MS)
      protocol.collectResponse((f) => {
        clearTimeout(timer)
        protocol.collectResponse(null)
        resolveFrame(f)
      })
      try {
        protocol.handleIncoming(msg)
      } catch (error) {
        clearTimeout(timer)
        protocol.collectResponse(null)
        rejectFrame(error)
      }
    })

    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(frame))
  } catch (error) {
    res.writeHead(500, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32603, message: error instanceof Error ? error.message : String(error) } }))
  }
}
