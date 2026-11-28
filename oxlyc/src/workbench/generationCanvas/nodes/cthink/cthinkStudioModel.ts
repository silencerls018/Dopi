import type { SimpaiPreset } from '../../../../desktop/simpaiBridgeTypes'

export type CThinkMediaKind = 'image' | 'video' | 'audio'

export type CThinkMediaSlot = {
  key: string
  kind: CThinkMediaKind
  label: string
  required: boolean
  index: number
}

const MEDIA_CONFIG = {
  image: { slots: 'image_slots', min: 'min_images', max: 'max_images' },
  video: { slots: 'video_slots', min: 'min_videos', max: 'max_videos' },
  audio: { slots: 'audio_slots', min: 'min_audios', max: 'max_audios' },
} as const

function number(value: unknown): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? Math.max(0, Math.round(parsed)) : 0
}

function inputTaskUses(kind: CThinkMediaKind, tasks: string[]): boolean {
  if (kind === 'image') {
    return tasks.some((task) =>
      /(^image_|multi_image|_image_edit|image_detail|image_object|image_face|image_pose|image_view)/.test(task),
    )
  }
  if (kind === 'video') return tasks.some((task) => /(^video_|video_edit|video_extend|video_upscale|video_audio)/.test(task))
  return tasks.some((task) => /(^audio_|audio_to|_audio_to_|video_audio)/.test(task))
}

function fallbackSlotKeys(kind: CThinkMediaKind, count: number): string[] {
  if (kind === 'image') return ['scene_canvas_image', ...Array.from({ length: 9 }, (_, index) => `scene_input_image${index + 1}`)].slice(0, count)
  if (kind === 'video') return ['scene_video', 'scene_reference_video', 'scene_reference_video2'].slice(0, count)
  return ['scene_audio', 'scene_audio2', 'scene_audio3'].slice(0, count)
}

function semanticLabel(kind: CThinkMediaKind, index: number): string {
  if (kind === 'image') return index === 0 ? '主体图片' : `参考图片 ${index}`
  if (kind === 'video') return index === 0 ? '主体视频' : `参考视频 ${index}`
  return index === 0 ? '主体音频' : `参考音频 ${index}`
}

/**
 * SimpAI 的 schema 带有一套通用槽位，其中不少 visible=true 但当前任务根本不会读取。
 * 这里以 media_capability + supported_tasks 为准，只暴露真实可消费的槽位。
 */
export function mediaSlotsForPreset(preset: SimpaiPreset): CThinkMediaSlot[] {
  const capability = preset.media_capability || {}
  const tasks = Array.isArray(capability.supported_tasks) ? capability.supported_tasks.map(String) : []
  const schemaSlots = Array.isArray(preset.schema?.upload_slots) ? preset.schema.upload_slots : []
  const rows: CThinkMediaSlot[] = []

  ;(Object.keys(MEDIA_CONFIG) as CThinkMediaKind[]).forEach((kind) => {
    const config = MEDIA_CONFIG[kind]
    const minimum = number(capability[config.min])
    let maximum = number(capability[config.max])
    let keys = Array.isArray(capability[config.slots]) ? (capability[config.slots] as unknown[]).map(String) : []

    // SAM3 视频编辑使用专属槽，旧 preset 的 media_capability 没有把它列进 video_slots。
    if (kind === 'video' && inputTaskUses(kind, tasks)) {
      const samSlots = schemaSlots
        .filter((slot) => slot.visible !== false && slot.interactive !== false && /^sam3_.*video/.test(slot.key))
        .map((slot) => slot.key)
      if (!keys.length && samSlots.length) keys = samSlots
      maximum = Math.max(maximum, samSlots.length)
    }

    if (!maximum || (!minimum && !inputTaskUses(kind, tasks))) return
    if (!keys.length) keys = fallbackSlotKeys(kind, maximum)
    keys = keys.slice(0, maximum)
    keys.forEach((key, index) => rows.push({ key, kind, label: semanticLabel(kind, index), required: index < minimum, index }))
  })
  return rows
}

export function initiallyVisibleSlotCount(preset: SimpaiPreset, kind: CThinkMediaKind): number {
  const capability = preset.media_capability || {}
  const config = MEDIA_CONFIG[kind]
  const minimum = number(capability[config.min])
  const tasks = Array.isArray(capability.supported_tasks) ? capability.supported_tasks.map(String) : []
  return Math.max(minimum, inputTaskUses(kind, tasks) ? 1 : 0)
}

export function outputPaths(record: Record<string, unknown>): string[] {
  const paths: string[] = []
  const seen = new Set<string>()
  const visit = (value: unknown, depth = 0): void => {
    if (depth > 3 || value == null) return
    if (typeof value === 'string') {
      if (/\.(png|jpe?g|webp|gif|mp4|webm|mov|wav|mp3|flac)$/i.test(value) && !seen.has(value)) {
        seen.add(value)
        paths.push(value)
      }
      return
    }
    if (Array.isArray(value)) {
      value.forEach((item) => visit(item, depth + 1))
      return
    }
    if (typeof value !== 'object') return
    const row = value as Record<string, unknown>
    // SimpAI 的一个成果会同时带原始输出路径和内部资产缓存路径；它们是同一份媒体，
    // 每个 asset 只取优先级最高的一个路径，避免在画布上创建两个相同节点。
    const preferred = row.output_path || row.original_output_path || row.path || row.file
    visit(preferred, depth + 1)
  }
  visit(record.assets)
  if (!paths.length) visit(record.asset)
  return paths
}

export function resultKindFromPath(path: string, fallback: string): CThinkMediaKind {
  if (/\.(mp4|webm|mov)$/i.test(path)) return 'video'
  if (/\.(wav|mp3|flac|ogg|m4a|aac)$/i.test(path)) return 'audio'
  if (/\.(png|jpe?g|webp|gif|avif)$/i.test(path)) return 'image'
  return fallback === 'video' || fallback === 'audio' ? fallback : 'image'
}

export function resultNodePosition(
  source: { position: { x: number; y: number }; size?: { width: number; height: number } },
  index: number,
): { x: number; y: number } {
  const columns = 3
  return {
    x: source.position.x + (source.size?.width || 360) + 88 + (index % columns) * 332,
    y: source.position.y + Math.floor(index / columns) * 276,
  }
}
