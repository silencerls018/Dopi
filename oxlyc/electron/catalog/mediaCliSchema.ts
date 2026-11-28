import { cliArray as list, cliRecord as rec, mediaCliModelKey, type MediaCliControl, type MediaCliMode, type MediaCliModel, type MediaCliScalar, type MediaCliSlot } from './mediaCliContract'

const scalar = (v: unknown): v is MediaCliScalar => ['string', 'number', 'boolean'].includes(typeof v)
const labels: Record<string, string> = { ratio: '画面比例', resolution: '分辨率', duration: '时长（秒）', effort: '推理强度', count: '生成数量', seed: '随机种子' }
function control(key: string, value: unknown, fallback?: unknown): MediaCliControl | null {
  const p = rec(value), options = list(p.options).flatMap(v => scalar(v) ? [{ value: v, label: String(rec(p.option_labels)[String(v)] ?? v) }] : scalar(rec(v).value) && rec(v).disabled !== true ? [{ value: rec(v).value as MediaCliScalar, label: String(rec(v).label ?? rec(v).value) }] : [])
  const base = { key, label: String(p.label || labels[key] || key), options, optional: p.required_field !== true }
  const selected = p.default ?? fallback
  if (options.length) return { ...base, type: 'select', ...(scalar(selected) && options.some(o => o.value === selected) ? { defaultValue: selected } : {}) }
  if (typeof p.min === 'number' && typeof p.max === 'number' && p.max >= p.min) return { ...base, type: 'number', min: p.min, max: p.max, step: typeof p.step === 'number' ? p.step : 1, ...(typeof selected === 'number' ? { defaultValue: selected } : {}) }
  if (typeof selected === 'boolean') return { ...base, type: 'boolean', defaultValue: selected }
  if (typeof selected === 'number') return { ...base, type: 'number', defaultValue: selected }
  return null
}
const slot = (kind: MediaCliSlot['kind'], min: number, max: number): MediaCliSlot => ({ kind, inputKey: `media_cli_${kind}`, label: { image_ref: '参考图片', first_frame: '首帧', last_frame: '尾帧', video_ref: '参考视频', audio_ref: '参考音频' }[kind], min, max })
function limit(raw: Record<string, unknown>, ...keys: string[]): number | undefined {
  for (const key of keys) if (typeof raw[key] === 'number' && Number.isInteger(raw[key]) && Number(raw[key]) >= 0) return Math.min(Number(raw[key]), 100)
  return undefined
}
export const NADOU_SCENARIOS = {
  text2img: { kind: 'image', label: '文字生图', functionId: 'F_IMAGE_T2IPARAM' },
  image_ref: { kind: 'image', label: '参考生图', functionId: 'F_IMAGE_I2IPARAM' },
  text2video: { kind: 'video', label: '文字生视频', functionId: 'F_VIDEO_T2VPARAM' },
  first_last_frame: { kind: 'video', label: '首尾帧', functionId: 'F_VIDEO_I2VPARAM' },
  multi_reference: { kind: 'video', label: '多参考视频', functionId: 'F_VIDEO_REFPARAM' },
  video_edit: { kind: 'video', label: '视频编辑', functionId: 'F_VIDEO_EDITPARAM' },
  motion_control: { kind: 'video', label: '动作控制', functionId: 'F_VIDEO_ACTIONPARAM' },
} as const
export function nadouModel(raw: Record<string, unknown>, scenario: keyof typeof NADOU_SCENARIOS, label: string): MediaCliModel | null {
  const spec = NADOU_SCENARIOS[scenario], name = raw.name
  if (typeof name !== 'string' || !name || raw.history_only === true || raw.disabled === true) return null
  // The public function contract does not yet specify first/last edge handles.
  // Do not offer a mode whose explicit frame roles this adapter cannot preserve.
  if (scenario === 'first_last_frame') return null
  const defaults = { ...rec(raw.defaults) }, enums = rec(raw.enums), enumOptions = rec(raw.enum_options), ranges = rec(raw.ranges), limits = rec(raw.limits)
  const params = [...new Set([...Object.keys(defaults), ...Object.keys(enums), ...Object.keys(enumOptions), ...Object.keys(ranges)])].filter(key => !['model', 'prompt', 'references', 'reference'].includes(key)).flatMap(key => {
    const range = rec(ranges[key]), options = enumOptions[key] ?? enums[key]
    const c = control(key, { options: list(options), min: range.min ?? range.minimum, max: range.max ?? range.maximum, step: range.step }, defaults[key]); return c ? [c] : []
  })
  // Canvas callbacks expose one output node. Until multi-output task delivery is
  // integrated, never charge for outputs that this adapter cannot return.
  for (const c of params) if (['count', 'generateCount', 'generate_count'].includes(c.key)) {
    if (c.options.length && !c.options.some(o => Number(o.value) === 1) || c.min !== undefined && c.min > 1) return null
    c.type = 'select'; c.options = [{ value: 1, label: '1' }]; c.defaultValue = 1; defaults[c.key] = 1
  }
  const slots: MediaCliSlot[] = []
  if (scenario === 'image_ref') slots.push(slot('image_ref', 1, limit(limits, 'max_images', 'maxImages', 'max_references') ?? 1))
  if (['multi_reference', 'video_edit', 'motion_control'].includes(scenario)) {
    const maxImage = limit(limits, 'max_images', 'maxImages'), maxVideo = limit(limits, 'max_videos', 'maxVideos'), maxAudio = limit(limits, 'max_audios', 'maxAudios')
    if (maxImage) slots.push(slot('image_ref', scenario === 'motion_control' ? 1 : 0, maxImage))
    if (maxVideo) slots.push(slot('video_ref', scenario !== 'multi_reference' ? 1 : 0, maxVideo))
    if (maxAudio) slots.push(slot('audio_ref', 0, maxAudio))
    if (!slots.length || scenario !== 'multi_reference' && !slots.some(s => s.kind === 'video_ref')) return null
  }
  return { provider: 'nadou', id: `${name}#${scenario}`, name: `${label || name} · ${spec.label}`, kind: spec.kind,
    modes: [{ id: scenario, label: spec.label, slots, params, defaults, functionId: spec.functionId }], raw }
}
export function xiaoyunqueModel(raw: Record<string, unknown>, kind: 'image' | 'video'): MediaCliModel | null {
  const id = kind === 'image' ? raw.name : raw.key
  if (typeof id !== 'string' || !id || typeof raw.name !== 'string' || raw.disabled === true) return null
  const limits = rec(raw.material_limits), modes: MediaCliMode[] = []
  const controls = (source: Record<string, unknown>) => ['ratio', 'resolution', ...(kind === 'image' ? ['effort'] : ['duration'])].flatMap(key => { const c = control(key, source[key]); return c ? [c] : [] })
  const refSlots = () => (['image_ref', 'video_ref', 'audio_ref'] as const).flatMap((k, i) => {
    const max = limit(limits, `${['image', 'video', 'audio'][i]}_total_limit`) ?? (i === 0 ? 1 : 0)
    return max ? [slot(k, 0, max)] : []
  })
  if (kind === 'image') {
    const params = controls(raw)
    modes.push({ id: 'text', label: '文字生图', slots: [], params, defaults: {} }, { id: 'reference', label: '参考生图', slots: [slot('image_ref', 1, limit(limits, 'image_total_limit') ?? 1)], params, defaults: {} })
  } else {
    for (const value of list(raw.creation_modes)) {
      const m = rec(value), key = String(m.key || '')
      if (m.disabled === true || !['text_to_video', 'reference_generation', 'first_last_frame', 'video_edit', 'video_extend'].includes(key)) continue
      const flags: string[] = []
      if (['reference', 'edit', 'extend'].includes(String(m.task_type))) flags.push('--task-type', String(m.task_type))
      if (key === 'first_last_frame') flags.push('--generate-type', '1')
      const slots = key === 'text_to_video' ? [] : key === 'first_last_frame' ? [slot('first_frame', 1, 1), slot('last_frame', 0, 1)] : refSlots()
      if (key === 'video_edit' || key === 'video_extend') { const video = slots.find(s => s.kind === 'video_ref'); if (!video) continue; video.min = 1 }
      const modeRaw = { ...raw, ...(m.ratio ? { ratio: m.ratio } : {}), ...(key === 'video_edit' ? { duration: undefined } : {}) }
      modes.push({ id: key, label: String(m.name || m.label || ({ text_to_video: '文字生视频', reference_generation: '参考生成', first_last_frame: '首尾帧', video_edit: '视频编辑', video_extend: '视频延长' }[key])), slots, params: controls(modeRaw), defaults: {}, flags })
    }
    // Older catalogues expose a general generation command without mode metadata.
    if (!('creation_modes' in raw)) modes.push({ id: 'text', label: '文字生视频', slots: [], params: controls(raw), defaults: {} }, { id: 'reference', label: '参考生成', slots: refSlots(), params: controls(raw), defaults: {} })
  }
  return modes.length ? { provider: 'xiaoyunque', id: `${kind}:${id}`, name: raw.name, kind, modes, raw } : null
}
export function mediaCliArchetype(modelKey: string, meta: unknown) {
  const model = rec(meta).mediaCliModel as MediaCliModel | undefined
  if (!model || !['xiaoyunque', 'nadou'].includes(model.provider) || mediaCliModelKey(model) !== modelKey || !Array.isArray(model.modes) || !model.modes.length) return null
  return buildMediaArchetype(modelKey, model)
}
export function buildMediaArchetype(modelKey: string, model: Pick<MediaCliModel, 'kind' | 'name' | 'modes'>) {
  const transportTaskKind = model.kind === 'image' ? 'text_to_image' as const : 'text_to_video' as const
  const modes = model.modes.map(mode => ({ id: mode.id, vendorTerm: mode.label, hint: '', promptRequired: true,
    intent: !mode.slots.length ? 'text' as const : model.kind === 'image' ? 'edit' as const : mode.slots.some(s => s.kind === 'first_frame') ? 'firstlast' as const : 'character' as const,
    slots: mode.slots, params: mode.params, fixedParams: { media_cli_mode: mode.id }, transportTaskKind: model.kind === 'image' && mode.slots.length ? 'image_edit' as const : transportTaskKind }))
  return { id: `media-cli:${modelKey}`, family: `media-cli:${modelKey}`, label: model.name, kind: model.kind, identifierPatterns: [modelKey], modes, defaultModeId: modes[0].id, transportTaskKind }
}
