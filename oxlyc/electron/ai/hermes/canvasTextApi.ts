import { readCatalog } from '../../catalog/catalogStore'
import { resolveCatalogTextApi, textApiSelection } from '../../catalog/generalApiRuntime'
import type { TextApiDefault, TextApiReasoning, TextApiSelection } from '../../catalog/textApiSelectionContract'
import { globalReasoningChoices, type ReasoningLookup } from '../../bots/globalBotReasoning'
import { REASONING_EFFORT_VALUES } from '../../bots/hermesReasoning.generated'
import { isAstraModel } from '../astraPolicy'
import { hermesModelProvider, RESPONSES_PROVIDER, type ProfileModelRuntime } from './modelRuntimeConfig'

// A catalog can advertise levels the installed Hermes Runs API drops or remaps.
// Intersect with the transport vocabulary. Never use this list to add levels.
function canvasReasoning(choices: Omit<TextApiReasoning, 'selected'>, route: ProfileModelRuntime) {
  if (choices.managedByAccount) return choices
  const provider = hermesModelProvider(route)
  const allowed = new Set<string>(REASONING_EFFORT_VALUES)
  // The canvas uses custom providers, not Hermes' Codex app-server. These modes
  // are not ordinary numeric effort levels on the custom transport.
  allowed.delete('ultra')
  allowed.delete('persistent')
  if (provider === RESPONSES_PROVIDER) {
    // Mirror Hermes' agent/transports/codex.py _codex_efforts_for_route. A relay
    // and the public API need not accept the same levels for the same slug.
    const bare = route.model.trim().toLowerCase().split('/').at(-1)?.replace(/-900k$/, '') || ''
    let official = false
    try { official = new URL(route.baseUrl || '').hostname === 'api.openai.com' } catch { /* No verified public host. */ }
    const astra = bare === 'gpt-6-astra'
    const noOff = (astra && official) || /^(?:gpt-6\.2-(?:astra|sol)|gpt-6\.3-astra|gpt-6\.1-sol.*)$/.test(bare)
    const hasMax = noOff || bare.includes('gpt-5.6') || /^gpt-6-(?:sol|luna)/.test(bare) || bare === 'gpt-daybreak-blue-latest'
    if (official && /^(?:ft:)?(?:gpt-3\.5|gpt-4(?![0-9])|chatgpt-)/.test(bare)) allowed.clear()
    allowed.delete('minimal')
    if (noOff || isAstraModel(route.model)) allowed.delete('none')
    if (!hasMax) allowed.delete('max')
  } else if (provider === 'deepseek') {
    // DeepSeekProfile emits no thinking fields on v3 and maps xhigh to max.
    const name = route.model.trim().toLowerCase()
    if (name !== 'deepseek-flash' && !/^deepseek-v(?!3)/.test(name)) allowed.clear()
    allowed.delete('minimal')
    allowed.delete('xhigh')
  }
  const options = ['default', ...new Set(choices.state === 'available' ? choices.options.filter(level => allowed.has(level)) : [])]
  return { ...choices, options, state: choices.state === 'available' && options.length === 1 ? 'unknown' as const : choices.state }
}

function readChoice(value: unknown): TextApiDefault | undefined {
  if (value === undefined || value === null) return undefined
  if (!value || typeof value !== 'object') throw new Error('画布模型选择无效')
  const item = value as Record<string, unknown>
  if (typeof item.vendorKey !== 'string' || !item.vendorKey || typeof item.modelKey !== 'string' || !item.modelKey
    || (item.reasoningEffort !== undefined && (typeof item.reasoningEffort !== 'string' || !/^[a-z][a-z0-9_-]{0,31}$/.test(item.reasoningEffort)))) throw new Error('画布模型或推理强度无效')
  return { vendorKey: item.vendorKey, modelKey: item.modelKey, ...(item.reasoningEffort ? { reasoningEffort: item.reasoningEffort as string } : {}) }
}

/** Read-only canvas choices. Never changes the shared default or any BOT. */
export async function canvasTextApiSelection(value?: unknown, lookup: ReasoningLookup | 'direct' = 'connected-only'): Promise<TextApiSelection> {
  const preferred = readChoice(value), catalog = readCatalog(), selection = textApiSelection(catalog)
  const effective = preferred ? selection.choices.find(row => row.available && row.vendorKey === preferred.vendorKey && row.modelKey === preferred.modelKey) : selection.effective
  const selected = preferred || selection.selected
  if (!effective) return { ...selection, selected, effective: null }
  if (lookup === 'direct') return { ...selection, selected, effective: { vendorKey: effective.vendorKey, modelKey: effective.modelKey } }
  const sameDefault = effective.vendorKey === selection.effective?.vendorKey && effective.modelKey === selection.effective?.modelKey
  const model = catalog.models?.find(row => row.vendorKey === effective.vendorKey && row.modelKey === effective.modelKey)
  const vendor = catalog.vendors?.find(row => row.key === effective.vendorKey)
  const reasoning = canvasReasoning(await globalReasoningChoices(effective, lookup), {
    model: model?.modelAlias || effective.modelKey, baseUrl: vendor?.baseUrlHint ?? undefined,
    provider: vendor?.providerKind === 'anthropic' ? 'anthropic' : 'custom',
    apiType: vendor?.providerKind === 'openai-responses' ? 'openai-responses' : undefined,
  })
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
