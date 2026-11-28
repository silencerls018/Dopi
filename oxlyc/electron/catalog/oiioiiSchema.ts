import { sourceText } from '../i18n/uiText'
import type { OiioiiModel } from './oiioiiContract'
// Serializable subset, like libtvSchema: shared without importing renderer code into Electron.
type TaskKind = 'text_to_image' | 'image_edit' | 'text_to_video' | 'text_to_audio'
type ModelParameterControl = { key: string; label: string; type: 'select' | 'boolean'; options: { value: string | number; label: string }[]; defaultValue: string | number | boolean }
type ArchetypeMode = { id: string; intent: 'text' | 'edit' | 'character'; vendorTerm: string; hint: string; promptRequired: boolean; transportTaskKind: TaskKind;
  slots: { kind: 'image_ref' | 'video_ref' | 'audio_ref'; label: string; inputKey: string; min: number; max: number }[];
  params: ModelParameterControl[]; fixedParams?: Record<string, string> }
type ModelArchetype = { id: string; family: string; label: string; kind: 'image' | 'video' | 'audio'; identifierPatterns: string[]; modes: ArchetypeMode[]; defaultModeId: string; transportTaskKind: TaskKind }

export function parseOiioiiModel(value: unknown): OiioiiModel | null {
  if (!value || typeof value !== 'object') return null
  const m = value as OiioiiModel
  if (!Number.isSafeInteger(m.id) || m.id <= 0 || typeof m.key !== 'string' || !m.key || typeof m.name !== 'string' || !m.name || !['image', 'video', 'audio'].includes(m.domain)) return null
  if (m.variant != null && typeof m.variant !== 'string' || m.members_only != null && typeof m.members_only !== 'boolean') return null
  if (!m.generation_input_contract?.media || typeof m.generation_input_contract.prompt_only_supported !== 'boolean') return null
  if (['image', 'video', 'audio'].some(key => { const value = m.generation_input_contract.media[key as 'image']; return value != null && typeof value !== 'boolean' })) return null
  for (const limit of [m.reference_image_count_min, m.reference_image_count_max]) if (limit != null && (!Number.isInteger(limit) || limit < 0)) return null
  for (const list of [m.sizes, m.aspect_ratios, m.durations]) if (list != null && (!Array.isArray(list) || list.some(v => typeof v !== 'string'))) return null
  return m
}
export const oiioiiModelKey = (model: Pick<OiioiiModel, 'id'>) => `oiioii-${model.id}`
export function oiioiiAllowed(model: OiioiiModel, balance: Record<string, unknown>): boolean {
  const tier = String(balance.tier || '').toLowerCase()
  // Match the CLI quote contract: free vs paying tiers; missing identity is not eligibility.
  if (model.members_only && (!tier || tier === 'free' || tier === 'unknown')) return false
  const disabled = Array.isArray(balance.disabledModels) ? balance.disabledModels.map(String) : []
  return ![String(model.id), model.key, model.variant, model.name].some(value => value && disabled.includes(value))
}
function select(key: string, label: string, values: Array<string | number>): ModelParameterControl[] {
  return values.length ? [{ key, label, type: 'select', options: values.map(value => ({ value, label: String(value) })), defaultValue: values[0] }] : []
}
export function oiioiiDurations(values: string[] = []): number[] {
  const result = new Set<number>()
  for (const value of values) {
    const range = /^(\d+)-(\d+)$/.exec(value)
    if (range) { const low = Number(range[1]), high = Number(range[2]); if (low > 0 && high >= low && high - low <= 120) for (let n = low; n <= high; n++) result.add(n) }
    else if (/^\d+$/.test(value) && Number(value) > 0) result.add(Number(value))
  }
  return [...result]
}
export function oiioiiArchetype(modelKey: string, meta: unknown): ModelArchetype | null {
  const model = parseOiioiiModel((meta as { oiioiiModel?: unknown } | undefined)?.oiioiiModel)
  if (!model || oiioiiModelKey(model) !== modelKey) return null
  // image edit has one --image source; do not advertise unsupported multi-source editing.
  if (model.domain === 'image' && (model.reference_image_count_min || 0) > 1) return null
  const params = [...select('aspect_ratio', '画面比例', model.aspect_ratios || []),
    ...select('resolution', '分辨率', model.sizes || []), ...select('duration', '时长（秒）', oiioiiDurations(model.durations))]
  if (model.domain === 'audio' && model.key === 'suno') params.push({ key: 'instrumental', label: sourceText('instrumental'), type: 'boolean', options: [], defaultValue: false })
  const transportTaskKind = model.domain === 'image' ? 'text_to_image' : model.domain === 'video' ? 'text_to_video' : 'text_to_audio'
  const modes: ArchetypeMode[] = []
  if (model.generation_input_contract.prompt_only_supported) modes.push({ id: 'text', intent: 'text', vendorTerm: '文字生成', hint: sourceText('generateWithThisModelSOfficialParameters'), slots: [], params, promptRequired: true, transportTaskKind })
  const media = model.generation_input_contract.media
  const slots: ArchetypeMode['slots'] = []
  if (media.image && model.reference_image_count_max !== 0) slots.push({ kind: 'image_ref', label: sourceText('referenceImage'), inputKey: 'oiioii_images', min: model.reference_image_count_min || 0, max: model.domain === 'image' ? 1 : model.reference_image_count_max ?? 1 })
  if (media.video && model.domain === 'video') slots.push({ kind: 'video_ref', label: sourceText('referenceVideo'), inputKey: 'oiioii_videos', min: 0, max: 1 })
  if (media.audio && model.domain !== 'image') slots.push({ kind: 'audio_ref', label: sourceText('referenceAudio'), inputKey: 'oiioii_audios', min: 0, max: model.domain === 'audio' ? 3 : 1 })
  if (model.domain === 'audio') {
    // Official Seed Audio accepts either image or audio references, never both together.
    for (const slot of slots) modes.push({ id: slot.kind === 'image_ref' ? 'image-reference' : 'audio-reference', intent: 'character',
      vendorTerm: slot.kind === 'image_ref' ? '图片参考' : '音频参考', hint: sourceText('connectReferenceMediaSupportedByThisMode'),
      slots: [{ ...slot, min: Math.max(1, slot.min), max: slot.kind === 'image_ref' ? 1 : 3 }], params,
      promptRequired: true, transportTaskKind, fixedParams: { oiioii_reference_mode: 'true' } })
  } else if (slots.length) {
    if (model.domain === 'image') slots[0].min = Math.max(1, slots[0].min)
    if (slots.length === 1 && !model.generation_input_contract.prompt_only_supported) slots[0].min = Math.max(1, slots[0].min)
    modes.push({ id: 'reference', intent: model.domain === 'image' ? 'edit' : 'character', vendorTerm: '参考生成', hint: sourceText('connectAtLeastOneSupportedReferenceAsset'),
      slots, params, promptRequired: true, transportTaskKind: model.domain === 'image' ? 'image_edit' : transportTaskKind, fixedParams: { oiioii_reference_mode: 'true' } })
  }
  if (!modes.length) return null
  return { id: `oiioii:${model.id}`, family: `oiioii:${model.id}`, label: model.name, kind: model.domain, identifierPatterns: [modelKey], modes, defaultModeId: modes[0].id, transportTaskKind }
}
