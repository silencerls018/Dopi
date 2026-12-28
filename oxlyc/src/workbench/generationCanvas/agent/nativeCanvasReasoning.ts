import { getUiTextLocale } from '../../../../electron/i18n/uiText'

export type NativeReasoningModel = { reasoningEfforts?: string[]; defaultReasoningEffort?: string }

const labels: Record<string, string> = { default: '默认', none: '关闭', disabled: '关闭', enabled: '开启', minimal: '极低', low: '低', medium: '中', high: '高', xhigh: '超高', max: '最高', ultra: '极致', persistent: '持续处理' }
const order = ['default', 'none', 'disabled', 'enabled', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent']
const enLabels: Record<string, string> = { default: 'Default', none: 'Off', disabled: 'Off', enabled: 'On', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max', ultra: 'Ultra', persistent: 'Persistent' }
export const reasoningEffortLabel = (value: string): string => (getUiTextLocale() === 'en' ? enLabels : labels)[value] || value

/** Retain explicit intent when capabilities change; the caller must block an invalid selection until reselected. */
export function nativeCanvasReasoning(model: NativeReasoningModel | undefined, saved?: string) {
  const efforts = [...new Set(model?.reasoningEfforts?.filter(value => typeof value === 'string' && !!value) || [])]
  if (efforts.every(value => order.includes(value))) efforts.sort((a, b) => order.indexOf(a) - order.indexOf(b))
  const recommended = model?.defaultReasoningEffort && efforts.includes(model.defaultReasoningEffort) ? model.defaultReasoningEffort : undefined
  const value = model && saved ? saved : recommended || (efforts.length === 1 ? efforts[0] : undefined)
  return { efforts, recommended, value }
}
