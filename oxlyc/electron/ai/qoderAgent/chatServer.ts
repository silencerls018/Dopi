import { sourceText } from '../../i18n/uiText'
// Qoder 无头 agent 的**回环 OpenAI 兼容端点**（免 Key 文本后端的服务端半边）。
//
// 此路径复用 Hermes 的 custom provider 和官方工具执行循环，将 Qoder 账号能力
// 接成回环 Chat Completions 端点。Hermes 也有外部 ACP provider，但 ACP 本身不是
// 模型 tools/tool_calls API，替换这条路径仍需工具协议和会话语义的兼容验证。
//
// 对 Hermes 而言这就是一个普通 custom provider：syncApiRuntimeToProfile() 写
// OPENAI_BASE_URL + model.base_url，profile 的 .env 写 OPENAI_API_KEY。
// **但 .env 那把 key 对回环地址无效**（Hermes 的主机门控），必须同时有 config.yaml 的
// providers 条目，见 modelRuntimeConfig.withLoopbackEndpointProvider。
// **Hermes 侧零改动、注册表零新增**，因此不碰 Hermes升级维护.md 的合并面。
//
// 鉴权：绑定 127.0.0.1 只挡外网，挡不住本机其它进程拿用户的额度。所以这里校 Bearer——
// token 由 oxlyc 首次开启时生成并存进设置文件（用户从不需要看见或输入它），
// 之后每次启动复用同一份：它会随 base_url 一起落盘到各角色 Profile，换 token 等于让旧落盘值失效。
//
// 端口固定：profile 的 base_url 是**落盘**的，端口一漂就会留下指向死端口的配置。
// 端口被占则不启动并在返回值里说人话，绝不回退到别的端口（宁可不开，不可静默错位）。
// 选 49253 而不是紧邻 MCP：oxlyc 自己的 MCP 从 49152 起向后回退最多 50 个端口
// （capabilityCore/mcpHttpServer.ts，即 49152..49202 全是它的活动区），落在里面就会
// 双向撞车——MCP 漂上来占掉本端口导致后端起不动，或本端口挡住 MCP 且旧 a2a 注册把
// MCP 流量打到这个端点（本机 09-14 的 profile 里就有 http://127.0.0.1:49153/mcp 的残留）。
import http from 'node:http'
import { nativeAccountNetworkKey } from '../nativeAccountNetwork'
import crypto from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { readRequestBody as readBody } from '../../http/readRequestBody'
import { QODER_AGENT_MODEL_KEY, resolveQoderAgentEntry, toAgentPrompt, type QoderAgentEntry } from './workerLaunch'
import { QoderContinuousSessions } from './continuousSession'
import { selectChatTools, type ChatToolCall, type ToolSelection } from './toolBridge'
import { providerActivities, PROVIDER_ROUTE_HEADER } from '../providerActivity'
import type { ProviderObserver } from '../../../hermes-embed/embed/provider-activity-types'
import { createProgressStream } from './progressStream'

export const QODER_AGENT_FIXED_PORT = 49253
export const QODER_AGENT_VENDOR_KEY = 'qoder-agent'

/**
 * Hermes 给「回环 custom 端点」发的占位 Bearer：它按主机门控决定要不要把手里的 key
 * 发出去（GHSA-76xc-57q6-vm5m），127.0.0.1 派生不出 <VENDOR>_API_KEY，于是落到这个常量。
 * 真配置该走 Profile 的 providers 条目（见 modelRuntimeConfig.withLoopbackEndpointProvider）。
 */
export const HERMES_PLACEHOLDER_API_KEY = 'no-key-required'

let placeholderWarned = false

function warnOnceAboutPlaceholder(): void {
  if (placeholderWarned) return
  placeholderWarned = true
  console.warn('[qoder-agent] 调用方发来 Hermes 的占位 key（no-key-required）：该 Profile 没拿到 providers 条目里的真 token。已放行，但请检查角色 Profile 的 config.yaml 是否由本 app 同步过。')
}

/** base64url：catalog 的 applyApiKeyUpsert 会拒绝非 header-safe 字符，这里从源头保证可存。 */
export function newQoderAgentToken(): string {
  return crypto.randomBytes(32).toString('base64url')
}

export function isQoderAgentToken(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{16,}$/.test(value)
}

export type QoderAgentServerHandle = {
  port: number
  baseUrl: string
  /** 回环端点的 Bearer token（app 内部凭证，存 catalog，用户无感）。 */
  token: string
  close: () => Promise<void>
}

export type QoderAgentServerOptions = {
  /** Runtime opt-in gate; checked again after asynchronous request preparation. */
  isAvailable?: () => boolean
  /** Other installed CLI backends share this HTTP/tool-session adapter. */
  backendName?: string
  modelKey?: string
  allowHermesPlaceholder?: boolean
  sessions?: QoderContinuousSessions
  /** Close other native backend workers when their HTTP endpoint shuts down. */
  onClose?: () => Promise<void>
  port?: number
  /**
   * 回环端点的 Bearer token。不传则本次随机生成——但那样每次启动都会变，
   * 而它已被写进各角色 Profile 的 .env，重启即失效。生产路径由 service 传持久化的那份。
   */
  token?: string
  /** 注入以便单测（真机为 spawn 无头 Qoder）。末位 timeoutMs 由服务端统一下发。 */
  runAgent?: (entry: QoderAgentEntry, prompt: string, systemPromptAppend: string, onText: (text: string) => void, signal: AbortSignal, timeoutMs: number, selection: ToolSelection, model?: string, messages?: Array<{ role: string; content: unknown }>, reasoningEffort?: string, observer?: ProviderObserver) => Promise<ChatToolCall | ChatToolCall[] | void>
  resolveEntry?: () => QoderAgentEntry | null
  getModel?: () => string
  /** Explicit request-scoped model selection; never changes account defaults. */
  getModels?: () => Promise<string[]> | string[]
  /** Opt-in native adapters may expose distinct catalog models on the standard wire. */
  requestModelFromBody?: boolean
  getReasoningEffort?: () => string
  /** Maximum silence between valid model progress events; 0 disables it. */
  requestTimeoutMs?: number
  /** Structured backends validate before sending output. Keep HTTP status
   * available until then so permanent errors do not become retryable SSE 200s. */
  deferStreamHeaders?: boolean
  formatError?: (error: Error) => { status: number; code: string; message: string }
}

type ChatCompletionBody = {
  oxlyc_wait_for_completion?: unknown
  model?: unknown
  oxlyc_model?: unknown
  stream?: unknown
  messages?: Array<{ role?: unknown; content?: unknown; tool_calls?: unknown; tool_call_id?: unknown; name?: unknown }>
  tools?: unknown
  tool_choice?: unknown
  reasoning_effort?: unknown
  reasoning?: { effort?: unknown; enabled?: unknown }
};

const DEFAULT_TIMEOUT_MS = 300_000

function bearer(req: http.IncomingMessage): string {
  const header = Array.isArray(req.headers.authorization) ? req.headers.authorization[0] : req.headers.authorization || ''
  const match = /^Bearer\s+(.+)$/i.exec(header)
  return match ? match[1].trim() : ''
}

function tokenEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a)
  const bufB = Buffer.from(b)
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB)
}

/**
 * 返回 null = 通过；否则返回**指向病因**的原话。
 * 区分这三种失败很值：它们各自对应一处不同的配置错误，而用户只看得到一句「API Key 无效」。
 *  · 没带 Authorization 头 → 供应商 authType 被配成了 none（requestPipeline 的 authHeaders 会整个丢掉头）
 *  · 带了但不是 Bearer 格式 → authHeader 被配成了别的头名
 *  · Bearer 但值不对 → 端点重启过、token 换过了，而调用方手里那份是旧落盘值
 */
function authFailure(req: http.IncomingMessage, token: string, label: string, allowPlaceholder: boolean): string | null {
  const header = Array.isArray(req.headers.authorization) ? req.headers.authorization[0] : req.headers.authorization
  if (!header) return '缺少 Authorization 头：该供应商的 authType 必须是 bearer，none 会让 authHeaders() 整个丢掉鉴权头。'
  const got = bearer(req)
  if (!got) return 'Authorization 头不是 "Bearer <token>" 格式。'
  if (tokenEquals(got, token)) return null
  if (allowPlaceholder && got === HERMES_PLACEHOLDER_API_KEY) {
    // Hermes 有意的凭据外泄防护（GHSA-76xc-57q6-vm5m）：provider=custom 只在主机名命中官方域时
    // 才认 OPENAI_API_KEY，回环地址又派生不出 <VENDOR>_API_KEY，于是它拿这个哨兵来发请求。
    // 正规解法是让 Profile 带上 providers 条目（modelRuntimeConfig.withLoopbackEndpointProvider）。
    // 这里放行为的是让没走 oxlyc 同步链路的调用（Hermes 内部 A2A、cron、旧 Profile）也能用，
    // 同时把病因打进日志，而不是让用户面对一句无法自助的「token 过期」。
    // 绑定 127.0.0.1 决定了这一格不构成新的攻击面：本机进程不带该头同样能拿到同样的能力。
    warnOnceAboutPlaceholder()
    return null
  }
  // 带上长度指纹：一眼能分「调用方压根没拿到 key（15 位哨兵已被上面放行）」和「拿到了旧 key」。
  // 只报长度，不回显任何前缀。
  return `Bearer token 不匹配（收到 ${String(got.length)} 位，期望 ${String(token.length)} 位）：`
    + `本机端点可能换过 token，请在设置里关掉再打开 ${label} 文本后端开关。`
}

function rejectAuth(req: http.IncomingMessage, res: http.ServerResponse, token: string, label: string, allowPlaceholder: boolean): boolean {
  const failure = authFailure(req, token, label, allowPlaceholder)
  if (!failure) return false
  res.writeHead(401, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ error: { message: failure } }))
  return true
}

function completionChunk(id: string, created: number, model: string, delta: Record<string, unknown>, finishReason: string | null): string {
  return `data: ${JSON.stringify({
    id,
    object: 'chat.completion.chunk',
    created,
    model,
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  })}\n\n`
}

/**
 * 起回环端点。失败（端口被占 / 本机没有无头 Qoder）时返回 error 而不是抛，
 * 由设置页把原话显示给用户——这是可选后端，不能因为它挡住 app 启动。
 */
export async function startQoderAgentServer(
  options: QoderAgentServerOptions = {},
): Promise<{ ok: true; handle: QoderAgentServerHandle } | { ok: false; error: string }> {
  const label = options.backendName || 'Qoder'
  const modelKey = options.modelKey || QODER_AGENT_MODEL_KEY
  const allowPlaceholder = options.allowHermesPlaceholder !== false
  const entry = (options.resolveEntry || resolveQoderAgentEntry)()
  if (!entry) {
    return { ok: false, error: `本机没有找到 ${label} 的无头 CLI 入口，请检查安装位置或版本兼容性。` }
  }
  const port = options.port ?? QODER_AGENT_FIXED_PORT
  const token = options.token || newQoderAgentToken()
  const sessions = options.sessions || new QoderContinuousSessions({ runtimeKey: () => nativeAccountNetworkKey('qoder') })
  const timeoutMs = options.requestTimeoutMs ?? DEFAULT_TIMEOUT_MS

  // 在途请求的中止句：close 时统一 abort，避免 app 退出留下孤儿 Qoder 进程。
  const inflight = new Set<AbortController>()
  let closing: Promise<void> | undefined
  const available = () => !closing && options.isAvailable?.() !== false

  const server = http.createServer((req, res) => {
    void (async () => {
      const rejectUnavailable = () => {
        if (available()) return false
        res.writeHead(503, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: { code: 'compatibility_disabled', message: 'Hermes 账号兼容接入已关闭，请开启兼容模式或改选正式文本 API。' } }))
        return true
      }
      if (rejectUnavailable()) return
      const url = (req.url || '').split('?')[0]
      if (req.method === 'GET' && (url === '/v1/models' || url === '/models')) {
        if (rejectAuth(req, res, token, label, allowPlaceholder)) return
        const ids = options.requestModelFromBody ? [...new Set([modelKey, ...(await options.getModels?.() || [])])] : [modelKey]
        if (rejectUnavailable()) return
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ object: 'list', data: ids.map(id => ({ id, object: 'model', owned_by: modelKey })) }))
        return
      }
      if (req.method !== 'POST' || (url !== '/v1/chat/completions' && url !== '/chat/completions')) {
        res.writeHead(404, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: { message: sourceText('unknownEndpoint', { value1: req.method, value2: url }) } }))
        return
      }
      if (rejectAuth(req, res, token, label, allowPlaceholder)) return
      let body: ChatCompletionBody
      try {
        body = JSON.parse(await readBody(req)) as ChatCompletionBody
      } catch {
        res.writeHead(400, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: { message: sourceText('theRequestBodyIsNotValidJson') } }))
        return
      }
      const messages = Array.isArray(body.messages)
        ? body.messages.map((m) => ({ role: String(m.role ?? 'user'), content: m.content,
          tool_calls: m.tool_calls, tool_call_id: m.tool_call_id, name: m.name }))
        : []
      if (rejectUnavailable()) return
      let selection: ToolSelection
      try { selection = selectChatTools(body.tools, body.tool_choice) }
      catch (error) {
        res.writeHead(400, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: { message: error instanceof Error ? error.message : String(error) } }))
        return
      }
      const { prompt, systemPromptAppend } = toAgentPrompt(messages)
      if (!prompt.trim()) {
        res.writeHead(400, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: { message: sourceText('noUsableUserTextInMessages') } }))
        return
      }

      const requestedModel = body.oxlyc_model ?? (options.requestModelFromBody && body.model !== undefined && body.model !== modelKey ? body.model : undefined)
      if (requestedModel !== undefined && (typeof requestedModel !== 'string' || !requestedModel.trim() || requestedModel.length > 256)) {
        res.writeHead(400, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: { message: sourceText('theModelSelectedForThisTaskIsInvalid') } })); return
      }
      const id = `chatcmpl-${crypto.randomBytes(8).toString('hex')}`
      const created = Math.floor(Date.now() / 1000)
      const model = String(body.model || modelKey)
      const streaming = body.stream === true
      // Only authenticated, explicitly opted-in text requests wait without our
      // inactivity deadline. Existing BOT/tool callers retain their policy.
      const waitForCompletion = streaming && body.oxlyc_wait_for_completion === true && !selection.tools.length
      const abort = new AbortController()
      inflight.add(abort)
      res.on('close', () => { if (!res.writableEnded) abort.abort() })

      let text = ''
      let reasoning = ''
      const activity = providerActivities.begin(req.headers[PROVIDER_ROUTE_HEADER], id)
      abort.signal.addEventListener('abort', () => activity?.end(), { once: true })
      let failed: Error | null = null
      let toolCalls: ChatToolCall[] = []
      const startStream = () => {
        if (res.headersSent) return
        res.writeHead(200, {
          'content-type': 'text/event-stream',
          'cache-control': 'no-cache',
          connection: 'keep-alive',
          'x-accel-buffering': 'no',
        })
        res.write(completionChunk(id, created, model, { role: 'assistant' }, null))
      }
      if (streaming && !options.deferStreamHeaders) startStream()
      const progressStream = waitForCompletion ? createProgressStream(res, id, label) : undefined
      try {
        if (typeof requestedModel === 'string' && !(await options.getModels?.())?.includes(requestedModel)) {
          throw new Error('当前客户端已不提供选定模型，请刷新模型列表后重新选择。')
        }
        if (abort.signal.aborted) throw new Error('已取消')
        if (!available()) throw new Error('Hermes 账号兼容接入已关闭，请开启兼容模式或改选正式文本 API。')
        const selectedModel = typeof requestedModel === 'string' ? requestedModel : options.getModel?.()
        const currentEntry = (options.resolveEntry || resolveQoderAgentEntry)()
        if (!currentEntry) throw new Error(`${label} 安装路径已失效，请在设置中重新选择。`)
        const onText = (chunk: string) => {
          text += chunk
          if (chunk) progressStream?.update('responding')
          if (chunk) activity?.update({ phase: 'responding' })
          if (streaming) {
            startStream()
            res.write(completionChunk(id, created, model, { content: chunk }, null))
          }
        }
        // Hermes sends per-session reasoning settings using the OpenAI wire.
        // Preserve account defaults only when the request has no override.
        const requestedEffort = body.reasoning?.enabled === false ? 'none' : body.reasoning_effort ?? body.reasoning?.effort
        const effort = typeof requestedEffort === 'string' && requestedEffort.trim() ? requestedEffort.trim()
          : requestedModel === undefined ? options.getReasoningEffort?.() : undefined
        const observer: ProviderObserver = {
          onActivity: value => { activity?.update(value); progressStream?.update(value.phase) },
          onReasoning: chunk => {
            if (!chunk) return
            progressStream?.update('reasoning')
            activity?.update({ phase: 'reasoning' })
            if (streaming) {
              startStream()
              res.write(completionChunk(id, created, model, { reasoning_content: chunk }, null))
            } else reasoning += chunk
          },
        }
        const result = options.runAgent
          ? await options.runAgent(currentEntry, prompt, systemPromptAppend, onText, abort.signal, waitForCompletion ? 0 : timeoutMs, selection, selectedModel, messages, effort, observer)
          : await sessions.run(currentEntry, prompt, systemPromptAppend, onText, abort.signal, waitForCompletion ? 0 : timeoutMs, selection, selectedModel, messages, effort, observer)
        toolCalls = Array.isArray(result) ? result : result ? [result] : []
      } catch (error) {
        failed = error instanceof Error ? error : new Error(String(error))
      } finally {
        progressStream?.end()
        activity?.end()
        inflight.delete(abort)
      }

      const failure = failed ? options.formatError?.(failed) ?? { status: 502, message: failed.message } : undefined
      const failureBody = options.formatError ? failure : failed ? { message: failed.message } : undefined
      if (failure && !res.headersSent) {
        res.writeHead(failure.status, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: failureBody }))
        return
      }
      if (streaming) {
        if (failed) {
          res.write(`data: ${JSON.stringify({ error: failureBody })}\n\n`)
          res.end('data: [DONE]\n\n')
          return
        }
        startStream()
        if (toolCalls.length) res.write(completionChunk(id, created, model, { tool_calls: toolCalls.map((call, index) => ({ index, ...call })) }, null))
        res.write(completionChunk(id, created, model, {}, toolCalls.length ? 'tool_calls' : 'stop'))
        res.end('data: [DONE]\n\n')
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({
        id,
        object: 'chat.completion',
        created,
        model,
        choices: [{ index: 0, message: { role: 'assistant', content: text || null,
          ...(reasoning ? { reasoning_content: reasoning } : {}),
          ...(toolCalls.length ? { tool_calls: toolCalls } : {}) }, finish_reason: toolCalls.length ? 'tool_calls' : 'stop' }],
        usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
      }))
    })().catch((error) => {
      res.writeHead(500, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: error instanceof Error ? error.message : String(error) } }))
    })
  })
  server.unref()

  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      // 只 127.0.0.1：外网/局域网够不着。端口固定，被占就明确失败（见文件头理由）。
      server.listen(port, '127.0.0.1', () => resolve())
    })
  } catch (error) {
    const code = (error as { code?: string } | null)?.code
    return {
      ok: false,
      error: code === 'EADDRINUSE'
        ? `端口 ${String(port)} 已被占用，${label} 文本后端没能启动。请关闭占用该端口的程序后重试。`
        : `${label} 本地端点启动失败：${error instanceof Error ? error.message : String(error)}`,
    }
  }

  const actual = (server.address() as AddressInfo).port
  const baseUrl = `http://127.0.0.1:${String(actual)}/v1`
  // All account adapters share this server. Listening is not a model selection or a successful model call.
  console.info(`[oxlyc:account] ${label} 本机文本端点已监听：${baseUrl}`)
  return {
    ok: true,
    handle: {
      port: actual,
      baseUrl,
      token,
      close: () => closing ??= Promise.resolve().then(async () => {
        // Stop accepting connections before waiting for worker/session cleanup.
        const stopped = new Promise<void>((resolve) => server.close(() => resolve()))
        for (const abort of inflight) abort.abort()
        server.closeAllConnections()
        await Promise.all([stopped, sessions.close(), options.onClose?.()])
        console.info(`[oxlyc:account] ${label} 本机文本端点已关闭：${baseUrl}`)
      }),
    },
  }
}
