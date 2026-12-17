import {
  cliArray as list, cliRecord as record,
  type MediaCliControl as Control, type MediaCliSlot as Slot,
} from './mediaCliContract'

// Only this serializable, credential-free subset of the CLI catalogue goes to the canvas.
export type UpdreamKind = 'image' | 'video' | 'audio' | 'music' | 'text'
type Mode = {
  id: string
  label: string
  params: Control[]
  slots: Slot[]
  combinedMin?: { kinds: string[]; min: number }
  conditionalMax?: { when: 'has_video' | 'has_audio'; images?: number; videos?: number; audios?: number }
}
export type UpdreamModel = {
  type: UpdreamKind
  kind: 'image' | 'video' | 'audio' | 'text'
  key: string
  name: string
  modes: Mode[]
  maxReferences?: number
  maxDuration?: number
  audioOnlyReference?: boolean
}

export const updreamModelKey = (model: Pick<UpdreamModel, 'key' | 'type'>) => `updream-${model.type}-${model.key}`

type Config = Record<string, unknown>
const title = (v: unknown): string => typeof v === 'string' ? v.trim() : ''
const count = (v: unknown): number | undefined => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : undefined

function select(key: string, label: string, values: unknown, preferred: unknown): Control[] {
  const options: Control['options'] = []
  for (const entry of list(values)) {
    const raw = record(entry).value ?? entry
    if (record(entry).disabled === true || !(typeof raw === 'string' && raw.trim() || typeof raw === 'number' && Number.isFinite(raw))) continue
    const value = key === 'duration' ? Number(raw) : raw
    if (key === 'duration' && (!Number.isFinite(value) || Number(value) <= 0 && value !== -1)) continue
    const display = value === -1 ? '自动' : value === 'adaptive' ? '自适应' : String(value)
    options.push({ value, label: title(record(entry).label) || display })
  }
  if (!options.length) {
    if (Array.isArray(values) && values.length) throw new Error('Updream 模型可选参数格式有误，请稍后重新同步。')
    if (typeof preferred !== 'string' && typeof preferred !== 'number' || preferred === '') return []
    return select(key, label, [preferred], undefined)
  }
  const selected = options.find(option => String(option.value) === String(preferred)) || options[0]
  return [{ key, label, type: 'select', options, defaultValue: selected.value }]
}

function slot(kind: Slot['kind'], min: number, max: number): Slot {
  const label = { first_frame: '首帧', last_frame: '尾帧', image_ref: '参考图片', video_ref: '参考视频', audio_ref: '参考音频' }[kind]
  if (max > 100) throw new Error('Updream 返回的素材数量上限异常，请刷新模型。')
  return { kind, label, inputKey: `updream_${kind}`, min, max }
}

function imageModes(row: Config): Mode[] {
  const params = [
    ...select('aspect_ratio', '画面比例', row.ratios, row.default_ratio),
    ...select('resolution', '分辨率', row.resolutions, row.default_resolution),
    ...select('image_quality', '画质', row.qualities, row.default_quality),
    ...select('mj_version', '版本', row.mj_versions, row.default_mj_version),
  ]
  const min = count(row.min_reference_images) ?? 0
  const max = row.supports_image === false ? 0 : count(row.max_reference_images) ?? (row.supports_image ? 1 : 0)
  const modes: Mode[] = []
  if (min === 0) modes.push({ id: 'text', label: '文字生图', params, slots: [] })
  if (max > 0 && max >= min) modes.push({ id: 'reference', label: '参考生图', params, slots: [slot('image_ref', Math.max(1, min), max)] })
  return modes
}

const videoOperations = [
  ['text_to_video', 't2v', '文生视频'],
  ['image_to_video', 'i2v', '首帧生视频'],
  ['first_last_frame', 'firstlast', '首尾帧'],
  ['multi_frame', 'multiframe', '智能多帧'],
  ['reference_to_video', 'ref2v', '全能参考'],
  ['video_edit', 'video_edit', '视频编辑'],
  ['clip_to_video', 'clip2v', '视频续写'],
] as const

function videoSlots(id: string, constraints: Config, row: Config): Slot[] {
  if (id === 't2v') return []
  if (id === 'i2v') return [slot('first_frame', 1, 1)]
  if (id === 'firstlast') return [slot('first_frame', 1, 1), slot('last_frame', count(record(constraints.images).min) === 1 ? 0 : 1, 1)]
  const needsVideo = id === 'video_edit' || id === 'clip2v'
  const slots: Slot[] = []
  for (const [name, kind, defaultMin, defaultMax] of [
    ['images', 'image_ref', id === 'multiframe' ? 3 : 0, id === 'multiframe' ? 3 : id === 'ref2v' ? 1 : 0],
    ['videos', 'video_ref', needsVideo ? 1 : 0, needsVideo ? 1 : 0],
    ['audios', 'audio_ref', 0, 0],
  ] as const) {
    const range = record(constraints[name])
    const min = Math.max(defaultMin, count(range.min) ?? 0)
    const max = count(range.max) ?? count(row['max_reference_' + name]) ?? defaultMax
    if (max < min) return []
    if (max > 0 && (id !== 'multiframe' || kind === 'image_ref')) slots.push(slot(kind, min, max))
  }
  return slots
}

function videoModes(row: Config): Mode[] {
  const durations = list(row.durations)
  const offerAuto = row.supports_auto_duration === true && !durations.some(v => Number(v) === -1)
  const params = [
    ...select('aspect_ratio', '画面比例', row.aspect_ratios ?? row.ratios, row.default_aspect_ratio ?? row.default_ratio),
    ...select('resolution', '分辨率', row.resolutions, row.default_resolution),
    ...select('duration', '时长（秒）', offerAuto ? [...durations, -1] : durations, row.default_duration),
    ...select('mode', '模式', row.modes, row.default_mode),
    ...select('bitrate_mode', '码率', row.bitrate_modes, row.default_bitrate_mode),
    ...select('output_format', '输出格式', row.output_formats, row.default_output_format),
  ]
  if (row.supports_audio || row.supports_sound) {
    params.push({ key: row.supports_audio ? 'audio' : 'sound', type: 'boolean', label: '生成声音', defaultValue: row.default_audio !== false, options: [] })
  }
  const constraints = record(row.operation_constraints)
  const supported = list(row.operations ?? row.generate_types ?? (Object.keys(constraints).length ? Object.keys(constraints) : ['t2v']))
  const modes: Mode[] = []
  for (const [operation, id, label] of videoOperations) {
    if (!supported.includes(operation) && !supported.includes(id)) continue
    const rule = record(constraints[operation] ?? constraints[id])
    const slots = videoSlots(id, rule, row)
    if (id !== 't2v' && !slots.length) continue
    const visible = params.filter(control => {
      if (control.key === 'resolution' && id === 't2v') return row.t2v_hide_resolution !== true
      if (control.key === 'aspect_ratio' && (id === 'i2v' || id === 'firstlast')) return row.i2v_supports_ratio !== false
      return true
    })
    const mode: Mode = { id, label: title(rule.label) || label, slots, params: visible }
    const combined = record(rule.combined_min), conditional = record(rule.conditional_max)
    const min = count(combined.min)
    if (min) mode.combinedMin = { kinds: list(combined.media_types).map(title), min }
    if (conditional.when === 'has_video' || conditional.when === 'has_audio') {
      mode.conditionalMax = { when: conditional.when, images: count(conditional.images), videos: count(conditional.videos), audios: count(conditional.audios) }
    }
    modes.push(mode)
  }
  return modes
}

function audioModes(type: 'music' | 'audio', row: Config, voices: unknown): Mode[] {
  if (type === 'music') return [{
    id: 'music', label: '生成音乐', slots: [], params: [
      { key: 'is_instrumental', label: '纯音乐', type: 'boolean', defaultValue: false, options: [] },
      { key: 'lyrics', label: '歌词', type: 'text', optional: true, options: [] },
    ],
  }]
  const options = list(row.voices ?? voices).flatMap(v => {
    const voice = record(v)
    const value = title(voice.voice_id ?? voice.value ?? v)
    return value ? [{ value, label: title(voice.label ?? voice.name) || value }] : []
  })
  const voice = select('voice_id', '音色', options, row.default_voice_id)
  if (!voice.length) voice.push({ key: 'voice_id', label: '音色 ID', type: 'text', optional: true, options: [] })
  return [{
    id: 'audio', label: '语音合成', slots: [], params: [
      ...voice, { key: 'speed', label: '语速', type: 'number', min: 0.5, max: 2, step: 0.1, defaultValue: 1, options: [] },
    ],
  }]
}

export function parseUpdreamModels(type: UpdreamKind, payload: unknown): UpdreamModel[] {
  const data = record(payload)
  const rows = Array.isArray(payload) ? payload : data.models
  if (!Array.isArray(rows) || data.type && data.type !== type) throw new Error('Updream 模型目录格式有误，请重新同步。')
  const models: UpdreamModel[] = []
  const seen = new Set<string>()
  for (const entry of rows) {
    const row = record(entry)
    if (row.disabled || row.is_local || row.enabled === false || row.available === false || row.coming_soon) continue
    const key = title(row.value ?? row.key ?? row.model_name)
    if (!key || key.startsWith('-') || key.startsWith('local:') || seen.has(key)) continue
    const modes = type === 'text' ? [{ id: 'text', label: '生成文本', params: [], slots: [] }]
      : type === 'video' ? videoModes(row) : type === 'image' ? imageModes(row) : audioModes(type, row, data.system_voices)
    if (!modes.length) continue
    seen.add(key)
    models.push({ key, name: title(row.label ?? row.display_name ?? row.name) || key, type,
      kind: type === 'music' ? 'audio' : type, modes, maxReferences: count(row.max_total_references),
      ...(type === 'audio' && count(row.max_duration) && { maxDuration: count(row.max_duration) }),
      audioOnlyReference: row.supports_audio_only_ref === true,
    })
  }
  if (rows.length && !models.length && !rows.every(entry => {
    const row = record(entry)
    return row.disabled || row.is_local || row.enabled === false || row.available === false || row.coming_soon
  })) throw new Error('Updream 模型参数暂不兼容，请检查 CLI 版本后重新同步。')
  return models
}

export function updreamModel(modelKey: string, meta: unknown): UpdreamModel | null {
  const model = record(meta).updreamModel as UpdreamModel | undefined
  if (!model || !['image', 'video', 'audio', 'music', 'text'].includes(model.type) || !model.key || updreamModelKey(model) !== modelKey) return null
  if (model.kind !== (model.type === 'music' ? 'audio' : model.type) || !Array.isArray(model.modes) || !model.modes.length) return null
  if (!model.modes.every(mode => mode && mode.id && Array.isArray(mode.slots) && Array.isArray(mode.params))) return null
  return model
}

function intent(model: UpdreamModel, mode: Mode) {
  if (!mode.slots.length) return 'text' as const
  if (model.kind === 'image' || mode.id === 'video_edit' || mode.id === 'clip2v') return 'edit' as const
  if (mode.id === 'i2v') return 'single' as const
  if (mode.id === 'firstlast') return 'firstlast' as const
  return 'character' as const
}

export function updreamArchetype(modelKey: string, meta: unknown) {
  const model = updreamModel(modelKey, meta)
  if (!model || model.kind === 'text') return null
  const transportTaskKind = model.kind === 'image' ? 'text_to_image' as const : model.kind === 'video' ? 'text_to_video' as const : 'text_to_audio' as const
  const modes = model.modes.map(mode => ({
    id: mode.id, vendorTerm: mode.label, hint: '', promptRequired: true, slots: mode.slots, params: mode.params,
    intent: intent(model, mode), fixedParams: { updream_mode: mode.id },
    transportTaskKind: model.kind === 'image' && mode.slots.length ? 'image_edit' as const : transportTaskKind,
  }))
  const omniLike = modes.some(mode => mode.id === 'ref2v')
  return {
    id: `updream:${modelKey}`, family: `updream:${modelKey}`, label: model.name, kind: model.kind,
    identifierPatterns: [modelKey], modes, defaultModeId: modes[0].id, transportTaskKind, omniLike,
    mentionLabels: { image: '图片', video: '视频', audio: '音频' },
    ...(omniLike && modes.every(mode => mode.id === 't2v' || mode.id === 'ref2v') ? { automaticReferenceModeId: 'ref2v' } : {}),
  }
}
