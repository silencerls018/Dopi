import { readCatalog } from '../../catalog/catalogStore'
import { resolveCatalogTextApi } from '../../catalog/generalApiRuntime'
import { isRunningHubStandardModel, runningHubAccessDenied } from '../../catalog/runninghubAccess'
import { isLegacyNativeTextVendor } from '../../shared/legacyNativeTextBridge'
import { modelSupportsImageInput } from '../agentUserContent'
import { isAstraModel, isVersionedAstra } from '../astraPolicy'
import { ResponsesToolContext } from '../responsesToolContext'
import { buildLanguageModelForVendor } from '../vendorLanguageModel'

/** Resolve the exact selection and credentials from one main-process catalog snapshot.
 * A deleted/disabled entry, a native account bridge or an alias must never pick a replacement. */
export function directCanvasModel(vendorKey: string, modelKey: string, reasoningEffort?: string) {
  if (reasoningEffort && reasoningEffort !== 'default') throw new Error('直连对话使用模型默认推理设置，请刷新模型选择。')
  const unavailable = '所选直连模型不可用，请在模型与服务中检查文本 API、地址及密钥。'
  if (!vendorKey || !modelKey || isLegacyNativeTextVendor(vendorKey)) throw new Error(unavailable)
  try {
    const catalog = readCatalog()
    const vendor = catalog.vendors.find(v => v.key === vendorKey && v.enabled)
    const model = catalog.models.find(m => m.enabled && m.kind === 'text' && m.vendorKey === vendorKey && m.modelKey === modelKey)
    if (!model || !vendor?.baseUrlHint || (vendorKey === 'runninghub' && runningHubAccessDenied(catalog) &&
      isRunningHubStandardModel(catalog, model))) throw new Error(unavailable)
    const url = new URL(vendor.baseUrlHint.trim())
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error(unavailable)
    const connection = resolveCatalogTextApi(catalog, { vendorKey, modelKey })
    if (!connection || connection.provider === 'openai-codex') throw new Error(unavailable)
    const limit = Number((model.meta as { maxOutputTokens?: unknown })?.maxOutputTokens)
    const openai = url.hostname.toLowerCase() === 'api.openai.com' && connection.provider === 'custom'
    const responses = connection.apiType === 'openai-responses' || openai && isVersionedAstra(connection.model)
    const provider = responses ? { ...vendor, providerKind: 'openai-responses' as const } : vendor
    return {
      model: buildLanguageModelForVendor(provider, model, connection.apiKey, {
        redactDiagnostics: true,
        responsesToolContext: openai && responses ? new ResponsesToolContext() : undefined,
      }),
      isAnthropic: connection.provider === 'anthropic',
      astra: isAstraModel(connection.model) || responses && isVersionedAstra(connection.model),
      strictTools: responses || openai,
      maxTokens: Number.isSafeInteger(limit) && limit > 0 ? limit : undefined,
      vision: modelSupportsImageInput(modelKey, model.modelAlias, model.meta),
    }
  } catch {
    // Provider and vault errors can contain a URL, credentials or the full request payload.
    throw new Error(unavailable)
  }
}
