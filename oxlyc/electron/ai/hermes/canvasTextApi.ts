import { readCatalog } from '../../catalog/catalogStore'
import { resolveCatalogTextApi, textApiSelection } from '../../catalog/generalApiRuntime'
import type { TextApiDefault, TextApiSelection } from '../../catalog/textApiSelectionContract'
import { globalReasoningChoices, type ReasoningLookup } from '../../bots/globalBotReasoning'

function readChoice(value: unknown): TextApiDefault | undefined {
  if (value === undefined || value === null) return undefined
  if (!value || typeof value !== 'object') throw new Error('画布模型选择无效')
  const item = value as Record<string, unknown>
  if (typeof item.vendorKey !== 'string' || !item.vendorKey || typeof item.modelKey !== 'string' || !item.modelKey
    || (item.reasoningEffort !== undefined && (typeof item.reasoningEffort !== 'string' || !/^[a-z][a-z0-9_-]{0,31}$/.test(item.reasoningEffort)))) throw new Error('画布模型或推理强度无效')
  return { vendorKey: item.vendorKey, modelKey: item.modelKey, ...(item.reasoningEffort ? { reasoningEffort: item.reasoningEffort as string } : {}) }
}

/** Read-only canvas choices. Never changes the shared default or any BOT. */
export async function canvasTextApiSelection(value?: unknown, lookup: ReasoningLookup = 'connected-only'): Promise<TextApiSelection> {
  const preferred = readChoice(value), catalog = readCatalog(), selection = textApiSelection(catalog)
  const effective = preferred ? selection.choices.find(row => row.available && row.vendorKey === preferred.vendorKey && row.modelKey === preferred.modelKey) : selection.effective
  const selected = preferred || selection.selected
  if (!effective) return { ...selection, selected, effective: null }
  const sameDefault = effective.vendorKey === selection.effective?.vendorKey && effective.modelKey === selection.effective?.modelKey
  const reasoning = await globalReasoningChoices(effective, lookup)
  return { ...selection, selected, effective: { vendorKey: effective.vendorKey, modelKey: effective.modelKey }, reasoning: { ...reasoning,
    selected: reasoning.managedByAccount ? reasoning.accountReasoningEffort || 'default'
      : preferred?.reasoningEffort || (sameDefault && reasoning.options.includes(catalog.defaultTextReasoningEffort || '') ? catalog.defaultTextReasoningEffort : undefined) || 'default' } }
}

export async function resolveCanvasTextApi(value: unknown) {
  const choice = await canvasTextApiSelection(value, 'start-if-needed')
  if (!choice.effective) throw new Error('所选画布对话模型不可用，请重新选择；未自动换用其他模型。')
  const effort = choice.reasoning?.selected || 'default'
  if (!choice.reasoning?.managedByAccount && !choice.reasoning?.options.includes(effort)) throw new Error('所选画布模型不支持此推理强度，请重新选择。')
  const requested = readChoice(value)?.reasoningEffort
  if (choice.reasoning?.managedByAccount && requested && requested !== effort) throw new Error('此连接的推理强度由账号设置管理，请刷新选择后重试。')
  const runtime = resolveCatalogTextApi(readCatalog(), choice.effective)
  if (!runtime) throw new Error('所选画布模型连接不可用，请检查 API 配置。')
  return { runtime, reasoningEffort: choice.reasoning?.managedByAccount ? 'default' : effort }
}
