import { createHash, randomUUID } from 'node:crypto'
import type { CanvasChatActivity } from '../../shared/canvasChat'
import type { CanvasMcpClient, CanvasMcpResult } from './mcpClient'

const digest = (value: string) => createHash('sha256').update(value).digest('hex')
function signature(name: string, args: unknown) {
  const request = args as { name?: unknown; arguments?: unknown } | null
  const wrapped = name === 'oxlyc_canvas_run'
  const invalid = () => ({ operation: name, action: undefined, key: digest(JSON.stringify(['invalid', name, args])) })
  if (wrapped && (!request || typeof request.name !== 'string' ||
      Object.keys(request).some(k => k !== 'name' && k !== 'arguments'))) return invalid()
  const operation = wrapped && typeof request?.name === 'string' ? request.name : name
  let params = wrapped ? request?.arguments : args
  if (wrapped && typeof params === 'string') {
    try { params = JSON.parse(params) } catch { return invalid() }
  }
  if (params && typeof params === 'object' && !Array.isArray(params)) {
    const values = params as Record<string, unknown>
    params = Object.keys(values).sort().map(k => [k, values[k]])
    return { operation, action: values.action, key: digest(JSON.stringify([operation, params])) }
  }
  return invalid()
}
const reads = new Set(['oxlyc_read_canvas', 'oxlyc_find_canvas_nodes', 'oxlyc_canvas_directory',
  'oxlyc_read_turn_selection', 'oxlyc_list_models', 'oxlyc_read_chat_attachment', 'oxlyc_load_canvas_skill',
  'oxlyc_video_asset_catalog'])
const message = '相同操作连续多次没有进展，已停止重复尝试。请核对上次回执，已完成的部分会保留。'
const blocked = (repeat: boolean): CanvasMcpResult => ({ isError: true, content: [{ type: 'text',
  text: JSON.stringify({ status: 'blocked', reason: 'repeated_call', instruction: repeat ? message :
    '相同请求已多次返回相同内容。复用已有结果，按 nextOffset 续页或核对错误原因。没有新的依据就结束本轮，不要重复提交。' }) }] })

// Only consecutive calls with identical outcomes count. Keep no prompt, file content,
// or URL in the guard. Polling and productive calls must not consume a retry budget.
export class CanvasCallGuard {
  private last?: { key: string; outcome: string; count: number; time: number }
  private busy = 0
  constructor(private readonly notify?: (a: CanvasChatActivity) => void) {}

  async invoke(call: CanvasMcpClient['callTool'], name: string, args: unknown): Promise<CanvasMcpResult> {
    const { key, operation, action } = signature(name, args)
    const before = this.last
    if (before && before.key === key && Date.now() - before.time < 60_000 && before.count >= 3 && !this.busy) {
      if (++before.count === 5) this.notify?.({ id: randomUUID(), toolName: 'canvas.stalled', label: '已停止重复尝试',
        kind: 'notice', status: 'error', message, finishedAt: Date.now() })
      return blocked(before.count >= 5)
    }

    this.busy++
    try {
      const result = await call(name, args)
      if (this.busy > 1 || this.last !== before) { this.last = undefined; return result }
      const response = result.content?.[0]?.text ?? ''
      const rejected = result.isError || /^\{"status":"(?:blocked|rejected|invalid_arguments)"/u.test(response)
      const repeatedRead = reads.has(operation) || operation === 'oxlyc_drama_analysis' && action === 'missing_images' ||
        (operation === 'oxlyc_drama_analysis' || operation === 'oxlyc_asset_prompt_rewrite') &&
        ['next','material','read_card','read'].includes(String(action))
      if (!rejected && (!repeatedRead || !response || result.content?.some(c => c.type !== 'text'))) {
        this.last = undefined
        return result
      }
      const outcome = digest(response)
      const time = Date.now()
      const count = before && key === before.key && outcome === before.outcome && time - before.time < 60_000
        ? before.count + 1 : 1
      this.last = { key, outcome, count, time }
      return result
    } finally { this.busy-- }
  }
}
