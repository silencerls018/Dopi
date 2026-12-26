// 能力核 · 本地 RPC 传输（见 docs/archive/plan/2026-06-20-capability-core-headless-exposure.md §S4）。
//
// 一个最小 JSON-over-HTTP server，只监听 127.0.0.1（绝不开公网，S6 安全门之一），token 鉴权
// （Authorization: Bearer <token>，常数时间校验）。所有传输（CLI / MCP）都打它，路由到能力核。
// 用 node:http，**不引新依赖**（P1 极简）。
//
// A/B 模式路由（所见即所得 + 不静默损坏）：app 开着且改的正是**正在打开的项目** → 走渲染层网关
// （A 模式：实时应用进 store，画布即时刷新、需要确认时弹卡）；否则 → 磁盘网关（B 模式：直写盘）。
// 注入 isProjectOpen()（renderer 经 IPC 上报）。headless host 里 isProjectOpen 恒 false → 全走磁盘网关。
import http from 'node:http'
import { listenCanvasRelay } from '../ai/nativeCanvas/listenCanvasRelay'
import { InvalidRequestEncodingError, readRequestBody, RequestTooLargeError } from '../http/readRequestBody'
import { validLocalRequest } from './mcpLocalHttp'
import { CanvasOperationRejected } from '../shared/canvasOperationRejected'

import type { FetchTaskResultFn, RunTaskFn } from './core'
import { dispatch, RpcError } from './dispatcher'
import { createDiskGateway, createHermesGateway, createHybridGateway, createRendererGateway, type ProjectGateway } from './gateway'
import { isRendererAvailable } from './rendererBridge'
import { verifyToken } from './security'

export type RpcServerOptions = {
  /** 真实生成入口（runtime.runTask）。注入式：headless host 与 app 各自传同一份。 */
  runTask: RunTaskFn
  /** 异步任务轮询入口（runtime.fetchTaskResult）。图/视频异步生成等终态用。 */
  fetchTaskResult?: FetchTaskResultFn
  /** 该 projectId 是否正在某个 app 窗口里打开（命中则拒绝直写图变更）。headless: ()=>false。 */
  isProjectOpen?: (projectId: string) => boolean
}

function bearerToken(req: http.IncomingMessage): string {
  const header = req.headers.authorization || ''
  const match = /^Bearer\s+(.+)$/i.exec(Array.isArray(header) ? header[0] : header)
  return match ? match[1].trim() : ''
}

export type RpcServerHandle = {
  port: number
  close: () => Promise<void>
}

/** 启动 RPC server，监听 127.0.0.1 随机端口。返回端口与关闭句柄。 */
export async function startRpcServer(options: RpcServerOptions): Promise<RpcServerHandle> {
  const isProjectOpen = options.isProjectOpen || (() => false)
  // 三态路由（治「外部 MCP 生成到非当前项目 → 静默黑洞」，用户拍板 A）：
  // - 项目正在前台打开 + 渲染层可达 → 渲染层网关（A：读写实时刷画布 + 弹卡）。
  // - 窗口活着但项目没在前台 → 混合网关（读写走盘不动非活动 store + 付费确认弹全局卡，不打断）。
  // - 无窗口（headless host）→ 磁盘网关（认 env 逃生口）。
  // Phase 4 工具桥：Hermes 请求带 X-Hermes-oxlyc-Tools: 1 → 用 Hermes 专用网关
  // （免费画布操作 confirmPlan 直放行、付费生成走渲染层确认卡）。其它客户端照旧。
  const makeGateway = (projectId: string, oxlycTools: boolean): ProjectGateway => {
    if (oxlycTools) return createHermesGateway(projectId, () => isProjectOpen(projectId))
    if (!projectId || !isRendererAvailable()) return createDiskGateway(projectId)
    return isProjectOpen(projectId) ? createRendererGateway(projectId) : createHybridGateway(projectId)
  }

  const server = http.createServer((req, res) => {
    void (async () => {
      const send = (status: number, payload: unknown) => {
        const body = JSON.stringify(payload)
        res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), 'cache-control': 'no-store' })
        res.end(body)
      }
      try {
        if (!validLocalRequest(req)) throw new RpcError('不允许的本机请求来源', 403)
        if (req.method !== 'POST' || req.url !== '/rpc') throw new RpcError('仅支持 POST /rpc', 404)
        if (!verifyToken(bearerToken(req))) throw new RpcError('鉴权失败：token 无效', 401)
        const raw = await readRequestBody(req, { replyOnOverflow: true, strictUtf8: true })
        let parsed: { method?: unknown; params?: unknown }
        try {
          parsed = JSON.parse(raw || '{}')
        } catch {
          throw new RpcError('请求体非合法 JSON', 400)
        }
        if (!parsed || typeof parsed.method !== 'string' || !parsed.method ||
            (parsed.params !== undefined && (!parsed.params || typeof parsed.params !== 'object' || Array.isArray(parsed.params))))
          throw new RpcError('请提供有效的方法名及参数对象。', 400)
        const method = parsed.method
        const params = (parsed.params || {}) as Record<string, unknown>
        // Hermes 工具桥调用：rpcServer 侧识别头，dispatch 用 Hermes 网关。
        const oxlycTools = req.headers['x-hermes-oxlyc-tools'] === '1'
        const result = await dispatch(method, params, {
          isProjectOpen,
          runTask: options.runTask,
          fetchTaskResult: options.fetchTaskResult,
          makeGateway: (projectId: string) => makeGateway(projectId, oxlycTools),
        })
        send(200, { ok: true, result })
      } catch (error) {
        if (error instanceof RequestTooLargeError) {
          res.setHeader('connection', 'close')
          send(413, { ok: false, error: '请求体超过 8 MiB，请分批提交。' })
          return
        }
        const status = error instanceof RpcError ? error.httpStatus : error instanceof InvalidRequestEncodingError ? 400 : 500
        send(status, {
          ok: false,
          error: error instanceof Error ? error.message : String(error),
          ...(error instanceof CanvasOperationRejected && { rejection: error.reason }),
        })
      }
    })()
  })

  // The OS ephemeral range may include ports forbidden by Fetch even on localhost.
  const port = await listenCanvasRelay(server, new AbortController().signal)
  return { port, close: () => new Promise<void>(resolve => server.close(() => resolve())) }
}
