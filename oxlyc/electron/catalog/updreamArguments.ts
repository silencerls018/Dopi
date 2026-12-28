import { toUrlList } from './dreaminaInputFiles'
import type { MediaCliControl } from './mediaCliContract'
import { updreamModel, type UpdreamModel } from './updreamSchema'
import { isRequestedRatioControl } from './requestedImageRatio'

type Params = Record<string, unknown>
export type UpdreamReferences = { image: string[]; video: string[]; audio: string[] }
type Mode = UpdreamModel['modes'][number]

function scalar(control: MediaCliControl, raw: unknown) {
  const value = raw == null || raw === '' ? control.defaultValue : raw
  if (value == null && control.optional) return undefined
  if (control.type === 'select') {
    const selected = control.options.find(option => String(option.value) === String(value))
    if (selected) return selected.value
  }
  if (control.type === 'number' && (typeof value === 'string' || typeof value === 'number')) {
    const n = Number(value)
    const steps = (n - (control.min ?? 0)) / (control.step ?? 1)
    if (Number.isFinite(n) && Math.abs(steps - Math.round(steps)) < 1e-6 &&
      (control.min === undefined || n >= control.min) && (control.max === undefined || n <= control.max)) return n
  }
  if (control.type === 'boolean' && typeof value === 'boolean') return value
  if (control.type === 'text' && typeof value === 'string') return value
  throw new Error(`Updream「${control.label}」不在可用范围内，请重新选择。`)
}

function validateReferences(model: UpdreamModel, mode: Mode, refs: UpdreamReferences) {
  const counts = { images: refs.image.length, videos: refs.video.length, audios: refs.audio.length }
  const total = counts.images + counts.videos + counts.audios
  if (mode.slots.length && !total) throw new Error('请先连接此模式需要的参考素材。')
  if (model.maxReferences && total > model.maxReferences) throw new Error(`所选模型最多接受 ${model.maxReferences} 个参考素材。`)
  const combined = mode.combinedMin
  if (combined) {
    let sum = 0
    for (const kind of ['images', 'videos', 'audios'] as const) if (combined.kinds.includes(kind)) sum += counts[kind]
    if (sum < combined.min) throw new Error(`所选模式需要至少 ${combined.min} 个符合条件的参考素材。`)
  }
  if (counts.audios && !counts.images && !counts.videos && !model.audioOnlyReference && !combined?.kinds.includes('audios')) {
    throw new Error('当前模型不支持仅用音频参考，请同时添加图片或视频。')
  }
  const limit = mode.conditionalMax
  if (limit && (limit.when === 'has_video' ? counts.videos : counts.audios)) {
    for (const kind of ['images', 'videos', 'audios'] as const) {
      const max = limit[kind]
      if (max != null && counts[kind] > max) throw new Error('当前图像、视频和音频的组合超出模型参考数量限制。')
    }
  }
}

function readReferences(model: UpdreamModel, params: Params) {
  // Canvas requests have explicit projected slots. Headless calls can carry the standard fields instead.
  const projected = Boolean(params.updream_mode)
  const urls = (slot: unknown, standard: unknown) => toUrlList(projected ? slot : slot ?? standard)
  const frames = urls(params.updream_first_frame, params.first_frame_url)
  const tails = urls(params.updream_last_frame, params.last_frame_url)
  const images = urls(params.updream_image_ref, params.reference_image_urls ?? params.reference_images)
  const videos = urls(params.updream_video_ref, params.reference_video_urls ?? params.source_video_url)
  const audios = urls(params.updream_audio_ref, params.reference_audio_urls)
  if (!projected && !images.length && !frames.length && !tails.length) images.push(...toUrlList(params.image_url))
  const hasRefs = images.length || videos.length || audios.length
  const supports = (id: string) => model.modes.some(mode => mode.id === id)
  let id = params.updream_mode
  if (!id) {
    if (tails.length) id = 'firstlast'
    else if (frames.length) id = supports('i2v') ? 'i2v' : 'firstlast'
    else if (model.type === 'image') id = hasRefs ? 'reference' : 'text'
    else if (model.type === 'video' && !hasRefs) id = 't2v'
    else if (model.type === 'video' && supports('ref2v')) id = 'ref2v'
    else if (model.type === 'video') id = images.length === 1 && supports('i2v') ? 'i2v' : 'firstlast'
    else id = model.type
  }
  // Updream falls back from an empty omni panel to text only when that model really supports it.
  if (id === 'ref2v' && !hasRefs && !frames.length && !tails.length && supports('t2v')) id = 't2v'
  const mode = model.modes.find(item => item.id === id)
  if (!mode) throw new Error('当前 Updream 模型不支持此生成模式，请同步模型后重新选择。')
  const refs: UpdreamReferences = { image: [], video: [], audio: [] }
  const useFrames = id === 'firstlast' || id === 'i2v'
  if (useFrames && !projected && !frames.length && images.length) frames.push(images[0])
  if (useFrames && !projected && !tails.length && images.length > 1) tails.push(images[1])
  if (useFrames && images.some(url => !frames.includes(url) && !tails.includes(url))) throw new Error('当前首尾帧模式无法发送多余的参考图。')
  const inputs = { first_frame: frames, last_frame: tails, image_ref: useFrames ? [] : images, video_ref: videos, audio_ref: audios }
  for (const [kind, urls] of Object.entries(inputs)) {
    const slot = mode.slots.find(slot => slot.kind === kind)
    if (!slot) {
      if (urls.length) throw new Error('当前模式不接受已连接的参考素材，请调整参考槽或切换模式。')
      continue
    }
    if (urls.length < slot.min || urls.length > slot.max) throw new Error(`${slot.label}数量不符合当前 Updream 模型要求。`)
    if (kind === 'video_ref') refs.video.push(...urls)
    else if (kind === 'audio_ref') refs.audio.push(...urls)
    else refs.image.push(...urls)
  }
  validateReferences(model, mode, refs)
  return { mode, refs }
}

/** Shared by the no-upload price check and the actual submit. Only public model controls are forwarded. */
export function prepareUpdreamGeneration(modelKey: string, meta: unknown, prompt: string, input: Params) {
  const model = updreamModel(modelKey, meta)
  if (!model) throw new Error('请同步 Updream 模型目录并重新选择模型。')
  if (!prompt.trim()) throw new Error('请输入 Updream 生成描述。')
  const { mode, refs } = readReferences(model, input)
  const params: Params = {}
  for (const control of mode.params) {
    const raw = input[control.key]
    const value = isRequestedRatioControl(model.type, control, raw) ? raw : scalar(control, raw)
    if (value === undefined) continue
    const key = model.type === 'image' && control.key === 'resolution' ? 'image_resolution'
      : model.type === 'image' && control.key === 'aspect_ratio' ? 'ratio' : control.key
    params[key] = value
  }
  // Dopi dispatches one job per requested variant.
  if (model.type === 'image') {
    params.num_images = 1
    if (model.key.startsWith('midjourney') && (params.mj_version ?? 'v7') === 'v7') params.image_resolution = '1k'
  }
  if (model.type === 'video') {
    params.generate_type = mode.id
    if (params.duration == null) params.duration = 4 // Official CLI fallback when no duration list is exposed.
  }
  if (model.type === 'music' && params.is_instrumental === true && params.lyrics) throw new Error('纯音乐模式不支持填写歌词。')
  return { model, params, refs }
}

export function updreamReferenceParams(model: UpdreamModel, params: Params, refs: UpdreamReferences) {
  const wire = { ...params }
  const { image, audio, video } = refs
  if (model.type === 'image') {
    if (image.length) wire.reference_images = image
    return wire
  }
  const type = params.generate_type
  if (type === 'i2v' || type === 'firstlast' || type === 'multiframe') {
    wire.image = image[0]
    if (type === 'firstlast' && image[1]) wire.last_image = image[1]
    if (type === 'multiframe') wire.ref_images = image.slice(1)
    return wire
  }
  const multiVideo = ['sed2-5', 'sed2-5-flash', 'icloudsky-sed2-5', 'meggy2'].includes(model.key)
  if (image.length) {
    if (type === 'clip2v' && !multiVideo) {
      if (image.length > 1) throw new Error('当前续写模式只允许一张尾帧。')
      wire.last_image = image[0]
    } else wire.ref_images = image
  }
  if (video.length) {
    if (multiVideo || video.length > 1) wire.ref_videos = video
    if (!multiVideo) wire.ref_video = video[0]
  }
  if (audio.length) wire.audio_urls = audio
  return wire
}

export function updreamPrompt(prompt: string, modelKey: string, refs: UpdreamReferences, type: unknown) {
  // Match the platform's numbered media markers without rewriting ordinary prose or unmatched labels.
  if (type === 'video_edit' && ['sed2-5', 'sed2-5-flash'].includes(modelKey) && !prompt.trimStart().startsWith('编辑视频：')) {
    prompt = '编辑视频：' + prompt
  }
  return prompt.replace(/@(图片|视频|音频|image|video|audio)(\d+)/gi, (token, label: string, digits: string) => {
    const kind = /^(图片|image)$/i.test(label) ? 'image' : /^(视频|video)$/i.test(label) ? 'video' : 'audio'
    if (Number(digits) < 1 || Number(digits) > refs[kind].length) return token
    if (kind === 'audio') return `<音频${digits}>`
    if (kind === 'video') return `<视频${digits}>`
    if (/^(?:sed2(?:-|$)|seedance|icloudsky-sed2)/i.test(modelKey)) return `@图片${digits}`
    if (modelKey === 'gpt-image-2') return `Image ${digits}:`
    if (modelKey === 'minimax-h3' || modelKey === 'hailuo-h3') return `<Picture ${digits}>`
    if (modelKey.startsWith('happyhorse') && type === 'ref2v') return `[Image ${digits}]`
    return `<图片${digits}>`
  })
}
