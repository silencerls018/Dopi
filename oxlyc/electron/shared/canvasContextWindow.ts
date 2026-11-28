/** Only model-advertised tiers are selectable; a capacity alone is not a tier list. */
export type CanvasContextWindow = { options: number[]; defaultTokens?: number; maxTokens?: number }
export const isContextTokens = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0
export const contextWindowLabel = (value: number): string => value >= 1_000_000 && value % 1_000_000 === 0
  ? `${value / 1_000_000}M` : value >= 1000 && value % 1000 === 0 ? `${value / 1000}K` : value.toLocaleString('en-US')

export function canvasContextWindow(options: unknown, defaultTokens?: unknown, maxTokens?: unknown): { contextWindow?: CanvasContextWindow } {
  const maximum = isContextTokens(maxTokens) ? maxTokens : undefined
  // A fixed maxInputTokens may describe the default tier; explicit native tiers take precedence.
  const tiers = Array.isArray(options) ? [...new Set(options.filter(isContextTokens))].sort((a, b) => a - b) : []
  if (!tiers.length && maximum === undefined) return {}
  return { contextWindow: { options: tiers, ...(isContextTokens(defaultTokens) && tiers.includes(defaultTokens) ? { defaultTokens } : {}),
    ...(maximum !== undefined ? { maxTokens: maximum } : {}) } }
}

export function assertCanvasContextWindow(model: { contextWindow?: CanvasContextWindow }, value?: number): void {
  if (value !== undefined && (!isContextTokens(value) || !model.contextWindow?.options.includes(value))) {
    throw new Error('当前模型未提供所选上下文档位，请刷新模型列表或恢复自动；本轮未发送')
  }
}
