import type { IncomingMessage } from 'node:http'
import { Agent } from 'undici'
import type { InstanceAdvertisement } from './lockfile'
import { CanvasOperationRejected } from '../shared/canvasOperationRejected'
import { CANVAS_PROCESS_VIDEO_TOOL } from '../shared/assistantFiles'

// Never trust a DNS name that happens to resolve to localhost. Dopi uses only
// IPv4 loopback and does not provide cross-origin access to browser scripts.
export function validLocalRequest(req: IncomingMessage): boolean {
  const port = req.socket.localPort
  const host = req.headers.host?.toLowerCase()
  if (!port || (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`)) return false
  if (req.headersDistinct.host?.length !== 1 || (req.headersDistinct.authorization?.length ?? 0) > 1) return false
  return req.headers.origin === undefined || req.headers.origin.toLowerCase() === `http://${host}`
}

// Undici's default headers timeout (5 min) can expire before a user confirms
// generation and polling finishes. Use the caller's bounded signal through
// response-body consumption. Never redirect a local token or proxy a project.
const dispatcher = new Agent({ headersTimeout: 0, bodyTimeout: 0 })

export function postLocalJson(port: number, path: string, token: string, payload: unknown, signal: AbortSignal,
  headers: Record<string, string> = {}): Promise<Response> {
  const options = {
    dispatcher,
    method: 'POST',
    redirect: 'error' as const,
    headers: { ...headers, 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(payload),
    signal,
  }
  return fetch(`http://127.0.0.1:${port}${path}`, options)
}

function generationTimeoutMs(): number {
  const poll = Number(process.env.OXLYC_POLL_TIMEOUT_MS)
  return Math.min(2_147_483_647, Math.max(15 * 60_000, (Number.isFinite(poll) ? poll : 0) + 5 * 60_000))
}

export function transportTimeoutMs(toolOrMethod: unknown, ordinaryTimeoutMs = 360_000): number {
  if (toolOrMethod === 'oxlyc_generate' || toolOrMethod === 'generate') return generationTimeoutMs()
  if (toolOrMethod === CANVAS_PROCESS_VIDEO_TOOL) return 9 * 60_000
  return ordinaryTimeoutMs
}

// A v1 desktop silently ignores unknown fields. A method it cannot recognize
// fails closed instead of committing a preview or overwriting concurrent edits.
function desktopMethod(method: string, params: Record<string, unknown>): string {
  if (method === 'canvas.read' && params.context !== undefined) return 'canvas.read.v2'
  if ((method === 'canvas.edit' || method === 'canvas.deleteNodes') &&
    (params.dryRun !== undefined || params.ifRevision !== undefined)) return method + '.v2'
  return method
}

export async function invokeDesktopRpc(instance: InstanceAdvertisement, method: string, params: Record<string, unknown>,
  hermes = false): Promise<unknown> {
  const rpcMethod = desktopMethod(method, params)
  const override = !hermes && Number(process.env.OXLYC_RPC_TIMEOUT_MS)
  const timeoutMs = override && Number.isFinite(override) && override > 0
    ? Math.min(2_147_483_647, override)
    : transportTimeoutMs(method)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await postLocalJson(instance.port, '/rpc', instance.token, { method: rpcMethod, params },
      controller.signal, hermes ? { 'x-hermes-oxlyc-tools': '1' } : {})
    const body = (await res.json()) as { ok?: boolean; error?: string; result?: unknown; rejection?: string }
    if (!body.ok) {
      if (body.error && typeof body.rejection === 'string' && /^[a-z_]{1,64}$/.test(body.rejection))
        throw new CanvasOperationRejected(body.error, body.rejection)
      if (res.status === 404 && rpcMethod !== method && body.error === `未知方法: ${rpcMethod}`)
        throw new CanvasOperationRejected('正在运行的 Dopi 版本不支持此操作。本次未执行，请更新并重启桌面应用后重试，保留预览及版本条件。', 'desktop_upgrade_required')
      throw new Error(body.error || `RPC ${res.status}`)
    }
    return body.result
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error(`Dopi 无响应（${Math.round(timeoutMs / 1000)}s 超时）。操作可能已生效，请先查询状态，勿重复提交。`, { cause: error })
    }
    throw error
  } finally {
    clearTimeout(timer)
  }
}
