import { assertCanvasContextWindow, canvasContextWindow, isContextTokens } from '../../shared/canvasContextWindow'
type Json = Record<string, unknown>
const object = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value)
const config = (response: Json) => Array.isArray(response.configOptions)
  ? response.configOptions.find((value): value is Json => object(value) && value.id === 'context_window') : undefined

/** Verify the post-model-switch catalog and the applied echo, before starting inference. */
export async function applyWorkBuddyContext(rpc: { request(method: string, params: Json): Promise<Json> },
  sessionId: string, tokens: number, response: Json, signal: AbortSignal): Promise<Json> {
  signal.throwIfAborted()
  const option = config(response)
  const tiers = Array.isArray(option?.options) ? option.options.filter(object).map(row =>
    typeof row.value === 'string' && /^\d+$/.test(row.value) ? Number(row.value) : undefined).filter(isContextTokens) : []
  assertCanvasContextWindow(canvasContextWindow(tiers), tokens)
  const applied = await rpc.request('session/set_config_option', { sessionId, configId: 'context_window', value: String(tokens) })
  signal.throwIfAborted()
  if (config(applied)?.currentValue !== String(tokens)) throw new Error('WorkBuddy 未确认所选上下文档位，本轮未发送；请刷新后重试')
  return applied
}
