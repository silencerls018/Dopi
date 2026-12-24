import { ELEVENLABS_ORIGIN, ELEVENLABS_VENDOR, elevenLabsModelLabel, elevenLabsPurpose, record } from '../../../electron/catalog/elevenLabsSchema'
import { selectTaskMapping, type Mapping } from '../../../electron/catalog/types'
import { getUiTextLocale } from '../../../electron/i18n/uiText'
import { isCatalogVendorConnected } from '../../../electron/shared/catalogVendorConnection'
import { notifyNativeMediaRefresh, preloadModelOptions } from '../../config/modelCatalogCache'
import type { ModelOption } from '../../config/models'
import { getDesktopBridge } from '../../desktop/bridge'
import { isAdapterModelLocked } from '../../ui/onboarding/adapterVerificationViewModel'
import { listWorkbenchModelCatalogModels, listWorkbenchModelCatalogVendors } from '../api/modelCatalogApi'

export type SpeechChoice = { modelKey: string; label: string; enabled: boolean }

const vendorKey = ELEVENLABS_VENDOR
const taskKind = 'text_to_audio'
const changed = () => new Error(getUiTextLocale() === 'en'
  ? 'The speech model list changed. Select a model again.'
  : '配音模型列表已变化，请重新选择配音模型。')

function preference(id: string) {
  if (id === 'eleven_v4') return 0
  if (/^eleven_v\d+$/.test(id)) return 1
  return /turbo|flash/i.test(id) ? 3 : 2
}

/** Read the local catalog, including models the user has not yet enabled. */
export async function listSpeechChoices(): Promise<SpeechChoice[]> {
  const catalog = getDesktopBridge()?.modelCatalog
  if (!catalog) return []
  const filter = { vendorKey, taskKind, enabled: true }
  const [vendors, models, mappings] = await Promise.all([
    listWorkbenchModelCatalogVendors(),
    listWorkbenchModelCatalogModels({ vendorKey, kind: 'audio' }),
    catalog.listMappingsAsync?.(filter) ?? catalog.listMappings(filter),
  ])
  const vendor = vendors.find(item => item.key === vendorKey)
  if (!vendor || !isCatalogVendorConnected(vendor)) return []
  try {
    if (new URL(vendor.baseUrlHint || ELEVENLABS_ORIGIN).origin !== ELEVENLABS_ORIGIN) return []
  } catch { return [] }

  const choices: SpeechChoice[] = []
  for (const model of models) {
    const { modelKey, meta } = model
    if (model.vendorKey !== vendorKey || model.kind !== 'audio' || !modelKey || isAdapterModelLocked(meta)) continue
    const spec = record(record(meta).elevenLabs)
    if (elevenLabsPurpose(meta) !== 'speech' || spec.id !== modelKey) continue
    // A generic TTS fallback cannot guarantee the native ElevenLabs voice workflow.
    const mapping = selectTaskMapping(mappings as Mapping[], vendorKey, taskKind, modelKey)
    if (mapping?.modelKey !== modelKey || mapping.create?.audioResponse !== 'elevenlabs' || mapping.create.process) continue
    const name = String(spec.name || model.labelZh || modelKey)
    const label = getUiTextLocale() === 'en' ? name : elevenLabsModelLabel(modelKey, name, 'speech')
    choices.push({ modelKey, label, enabled: model.enabled })
  }
  return choices.sort((a, b) => Number(b.enabled) - Number(a.enabled) ||
    preference(a.modelKey) - preference(b.modelKey) || b.modelKey.localeCompare(a.modelKey, 'en', { numeric: true }))
}

/** The UI explicitly offers to enable a disabled model. Never infer consent from a stale enabled choice. */
export async function activateSpeechChoice(choice: SpeechChoice): Promise<ModelOption> {
  const { modelKey, enabled } = choice
  const current = (await listSpeechChoices()).find(item => item.modelKey === modelKey)
  if (!current) throw changed()
  if (!current.enabled) {
    if (enabled !== false) throw changed()
    const save = getDesktopBridge()?.modelCatalog.setModelsEnabledAsync
    if (!save) throw new Error(getUiTextLocale() === 'en'
      ? 'Restart the desktop app to enable this speech model.'
      : '请完整重启桌面软件后再启用配音模型。')
    await save([{ vendorKey, modelKey, enabled: true }])
  }

  notifyNativeMediaRefresh()
  const [options, fresh] = await Promise.all([preloadModelOptions('audio'), listSpeechChoices()])
  const option = options.find(row => row.vendor === vendorKey && row.modelKey === modelKey)
  if (!option || elevenLabsPurpose(option.meta) !== 'speech' || !fresh.some(row => row.modelKey === modelKey && row.enabled))
    throw changed()
  return option
}
