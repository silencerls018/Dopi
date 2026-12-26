import { sourceText } from '../i18n/uiText'
import { libtvImageSizing } from './libtvImageRatios'
// Serializable subset of the renderer archetype contract, shared across the IPC boundary.
type ModelParameterControl = { key: string; label: string; type: 'select' | 'number' | 'text'; options: { value: string | number | boolean; label: string }[]; defaultValue: string | number | boolean; min?: number; max?: number; step?: number; placeholder?: string }
type TaskKind = 'text_to_image' | 'image_edit' | 'text_to_video' | 'image_to_video'
type ArchetypeMode = {
  id: string; intent: 'text' | 'single' | 'firstlast' | 'character' | 'edit'; vendorTerm: string; hint: string;
  slots: { kind: 'image_ref' | 'first_frame' | 'last_frame' | 'video_ref' | 'source_video' | 'audio_ref'; label: string; min: number; max: number; inputKey: string; asArray?: boolean }[];
  params: ModelParameterControl[]; promptRequired: boolean; fixedParams?: Record<string, string>; transportTaskKind?: TaskKind; combineSlotsInto?: { key: string; flat: boolean }
}
type ModelArchetype = { id: string; family: string; label: string; kind: 'image' | 'video'; defaultModeId: string; transportTaskKind: TaskKind; identifierPatterns: string[]; modes: ArchetypeMode[] }

type RecordValue = Record<string, unknown>
const record = (value: unknown): RecordValue => value && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : {}
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : []
const scalar = (value: unknown): value is string | number | boolean => ['string', 'number', 'boolean'].includes(typeof value)

function parameter(key: string, raw: unknown): ModelParameterControl | null {
  const p = record(raw)
  const values = Array.isArray(raw) ? raw : list(p.enum)
  const options = values.flatMap(item => {
    const value = scalar(item) ? item : record(item).value
    return scalar(value) ? [{ value, label: String(record(item).displayName ?? value) }] : []
  })
  const label = String(p.displayName || (key === 'count' ? '生成数量' : key))
  if (options.length) return { key, label, type: 'select', options, defaultValue: scalar(p.default) ? p.default : options[0].value }
  if (p.component === 'switch') return { key, label, type: 'select', options: [{ value: 1, label: sourceText('on') }, { value: 0, label: sourceText('close') }], defaultValue: scalar(p.default) ? p.default : 0 }
  if (typeof p.min === 'number' && typeof p.max === 'number') return { key, label, type: 'number', options: [], min: p.min, max: p.max, ...(typeof p.step === 'number' ? { step: p.step } : {}), defaultValue: scalar(p.default) ? p.default : p.min }
  if (p.component === 'input') return { key, label, type: typeof p.default === 'number' ? 'number' : 'text', options: [], defaultValue: scalar(p.default) ? p.default : '', placeholder: String(p.placeholder || p.displayName || key) }
  return null
}

/** Translate supported modes only; unknown required controls still fail closed. */
export function archetypeFromLibtvSchema(modelKey: string, raw: unknown): ModelArchetype | null {
  const schema = record(raw)
  if (schema.modelKey !== modelKey) return null
  const properties = record(schema.properties), config = record(schema.config)
  const items = record(record(properties.modeType).items)
  const image = schema.modality === 'image' || 'image2image' in items
  const settings = config.settings
  const modeKeys = image ? ('image2image' in items ? ['image2image'] : []) : Object.keys(items)
  const textKey = image ? 'text2image' : 'text2video'
  if (record(config.generateTypes).text) modeKeys.unshift(textKey)
  if (!modeKeys.length) return null
  const modes: ArchetypeMode[] = []
  for (const modeType of [...new Set(modeKeys)]) {
    // Providers can add modes before our transport supports them (e.g. videoExtend2video).
    // Omit that mode without discarding the model's already-supported generation paths.
    if (modeType !== textKey && !(image
      ? ['image2image']
      : ['image2video', 'singleImage2video', 'frames2video', 'audio2video', 'mixed2video', 'videoEdit2video']).includes(modeType)) continue
    const keys = ['count', ...list(Array.isArray(settings) ? settings : record(settings)[modeType]), ...list(config.advancedSettings)].filter((key): key is string => typeof key === 'string')
    const params: ModelParameterControl[] = []
    for (const key of new Set(keys)) {
      if (image && key === 'frame_size' && !keys.includes('output_format') && libtvImageSizing(schema, undefined).omitFrameSize) continue
      if (!(key in properties)) { if (key === 'count') continue; return null }
      const control = parameter(key, properties[key])
      if (!control) return null
      params.push(control)
    }
    const range = list(items[modeType])
    const min = Number(range[0]), max = Number(range[1])
    const mode: ArchetypeMode = { id: modeType, intent: 'text', vendorTerm: '', hint: sourceText('parametersSynchronizedWithLibtv'), slots: [], params, promptRequired: true, fixedParams: { modeType }, transportTaskKind: image ? 'image_edit' : 'image_to_video' }
    if (modeType === textKey) {
      mode.id = image ? 't2i' : 't2v'; mode.vendorTerm = image ? '文生图' : '文生视频'
      mode.transportTaskKind = image ? 'text_to_image' : 'text_to_video'
      if (image) delete mode.fixedParams
    } else {
      if (!Number.isFinite(min) || !Number.isFinite(max) || max < 1 || min > max) return null
      if (modeType === 'image2image' || modeType === 'image2video') {
        mode.id = image ? 'i2i' : 'image-reference'; mode.intent = 'single'; mode.vendorTerm = image ? '图生图' : '图片参考'
        mode.slots = [{ kind: 'image_ref', label: sourceText('referenceImage'), min: Math.max(1, min), max, inputKey: 'libtv_images' }]
      } else if (modeType === 'singleImage2video') {
        mode.id = 'i2v'; mode.intent = 'single'; mode.vendorTerm = '图生视频'
        mode.slots = [{ kind: 'first_frame', label: sourceText('firstFrame'), min: 1, max: 1, inputKey: 'libtv_images', asArray: true }]
      } else if (modeType === 'frames2video') {
        mode.id = 'firstlast'; mode.intent = 'firstlast'; mode.vendorTerm = '首尾帧'
        mode.slots = [{ kind: 'first_frame', label: sourceText('firstFrame'), min: 1, max: 1, inputKey: 'libtv_first' }, { kind: 'last_frame', label: sourceText('lastFrame'), min: min > 1 ? 1 : 0, max: 1, inputKey: 'libtv_last' }]
        mode.combineSlotsInto = { key: 'libtv_images', flat: true }
      } else if (modeType === 'audio2video') {
        mode.id = 'audio'; mode.intent = 'character'; mode.vendorTerm = '音频驱动'
        mode.slots = [{ kind: 'audio_ref', label: sourceText('audio'), min, max, inputKey: 'libtv_audios' }]
      } else if (modeType === 'mixed2video' || modeType === 'videoEdit2video') {
        const caps = record(record(properties.modeType)[`${modeType}Config`])
        const editing = modeType === 'videoEdit2video'
        mode.id = editing ? 'video-edit' : 'multimodal'; mode.intent = editing ? 'edit' : 'character'; mode.vendorTerm = editing ? '视频编辑' : '全能参考'
        for (const [field, kind, inputKey, label] of [
          [editing ? 'imageMaxWithVideo' : 'imageMax', 'image_ref', 'libtv_images', '参考图'],
          ['videoMax', editing ? 'source_video' : 'video_ref', 'libtv_videos', '参考视频'],
          ...(!editing ? [['audioMax', 'audio_ref', 'libtv_audios', '参考音频']] : []),
        ] as const) {
          const cap = caps[field]
          if (typeof cap === 'number' && cap > 0) mode.slots.push({ kind: kind as ArchetypeMode['slots'][number]['kind'], label, min: editing && kind === 'source_video' ? 1 : 0, max: cap, inputKey })
        }
        if (!mode.slots.length) return null
      } else return null
    }
    modes.push(mode)
  }
  if (!modes.length) return null
  return { id: `libtv-schema:${modelKey}`, family: 'libtv', label: modelKey, kind: image ? 'image' : 'video', defaultModeId: modes[0].id, transportTaskKind: modes[0].transportTaskKind!, identifierPatterns: [modelKey], modes }
}

const cache = new WeakMap<object, ModelArchetype | null>()
export function resolveSyncedLibtvArchetype(modelKey: string, meta: unknown): ModelArchetype | null {
  const schema = record(meta).libtvSchema
  if (!schema || typeof schema !== 'object' || record(schema).modelKey !== modelKey) return null
  if (!cache.has(schema)) cache.set(schema, archetypeFromLibtvSchema(modelKey, schema))
  return cache.get(schema) || null
}
