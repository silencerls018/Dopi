import type { NativeMediaKind, NativeMediaModel, NativeMediaParameter, NativeReferenceLimits } from './contract'
import { sourceText } from '../../i18n/uiText'

type DoubaoModel = { id: string; name: string; ratios: string[] }
type DoubaoImage = DoubaoModel & { backgrounds: string[] }
type DoubaoVideo = DoubaoModel & { durations: number[]; resolutions?: string[] } & NativeReferenceLimits
type MenuItem = { model: string; locked?: boolean }

export type DoubaoMediaOptions = {
  image: Array<MenuItem & DoubaoImage>
  video: Array<MenuItem & DoubaoVideo>
}

export const doubaoRatios = {
  image: ['auto', '9:21', '9:16', '2:3', '3:4', '1:1', '4:3', '3:2', '16:9', '21:9', '1:2'],
  video: ['auto', '3:4', '4:3', '9:16', '16:9', '1:1', '21:9'],
}

function videoDurations(id: string) {
  const max = /^seedance-2\.0(?:-|$)/.test(id) ? 15 : 30
  return Array.from({ length: max - 3 }, (_, index) => index + 4)
}

// A saved node may only have a model key. Preview its controls without claiming
// that the signed-in account has access to this version.
const previewNames = {
  image: ['Seedream 5.5', 'Seedream 5.0 Pro', 'Seedream 5.0 Flash', 'Seedream 4.5', 'Seedream 4.0'],
  video: ['Seedance 2.0 Fast', 'Seedance 2.0 Mini', 'Seedance 2.0', 'Seedance 2.5', 'Seedance 2.5 Flash'],
}

// Preview only. A real task always uses the current account menu below.
const previewLimits: Record<string, NativeReferenceLimits> = {
  'seedance-2.0-fast': { maxReferences: 10, maxVideoReferences: 1, maxVideoSeconds: 15 },
  'seedance-2.0-mini': { maxReferences: 1 },
  'seedance-2.5': { maxReferences: 30, maxVideoReferences: 10, maxAudioReferences: 10 },
  'seedance-2.5-flash': { maxReferences: 10, maxVideoReferences: 5, maxAudioReferences: 5 },
}

export function doubaoVideoLimits(row: NativeReferenceLimits): NativeReferenceLimits {
  const limits: NativeReferenceLimits = {}
  for (const key of ['maxReferences', 'maxVideoReferences', 'maxAudioReferences', 'maxMediaReferences'] as const) {
    const count = row[key]
    const ceiling = key === 'maxReferences' ? 30 : key === 'maxMediaReferences' ? 20 : 10
    if (count && Number.isInteger(count) && count > 0 && count <= ceiling) limits[key] = count
  }
  for (const key of ['maxVideoSeconds', 'maxAudioSeconds', 'maxMediaSeconds'] as const) {
    const seconds = row[key]
    if (seconds && Number.isFinite(seconds) && seconds > 0) limits[key] = seconds
  }
  return limits
}

function referenceNotice(limits: NativeReferenceLimits): string {
  const counts = [
    limits.maxReferences && `图片 ${limits.maxReferences} 张`,
    limits.maxVideoReferences && `视频 ${limits.maxVideoReferences} 段`,
    limits.maxAudioReferences && `音频 ${limits.maxAudioReferences} 段`,
  ].filter(Boolean)
  const totals = [
    limits.maxMediaReferences && `音视频合计最多 ${limits.maxMediaReferences} 段`,
    limits.maxVideoSeconds && `视频总时长最多 ${limits.maxVideoSeconds} 秒`,
    limits.maxAudioSeconds && `音频总时长最多 ${limits.maxAudioSeconds} 秒`,
    limits.maxMediaSeconds && `音视频总时长最多 ${limits.maxMediaSeconds} 秒`,
  ].filter(Boolean)
  return [`最多可参考${counts.join('、')}`, ...totals, '生成时会将所选素材发送到豆包，并使用当前登录账号的额度。'].join('。')
}

export function doubaoMediaPreview(kind: NativeMediaKind, id: string): NativeMediaModel | undefined {
  const name = previewNames[kind].find(value => value.toLowerCase().replace(/\s+/g, '-') === id)
  if (!name) return undefined
  return projectModel(kind, kind === 'image'
    ? { id, name, ratios: doubaoRatios.image, backgrounds: id === 'seedream-5.5' ? ['disable', 'enable'] : [] }
    : { id, name, ratios: doubaoRatios.video, durations: videoDurations(id), ...previewLimits[id] })
}

export function doubaoMediaModels(kind: NativeMediaKind, menu?: DoubaoMediaOptions): NativeMediaModel[] {
  if (!menu) {
    const preview = doubaoMediaPreview(kind, kind === 'image' ? 'seedream-5.5' : 'seedance-2.0-fast')
    return preview ? [preview] : []
  }
  const rows = menu[kind]
  if (!Array.isArray(rows)) return []
  const models: NativeMediaModel[] = []
  for (const row of rows) {
    // Only the stable catalog id and display name leave the main process.
    if (!row || row.locked || !row.model?.trim() || !row.name?.trim() || !row.id || !/^[a-z0-9][a-z0-9._-]{0,95}$/.test(row.id)
        || models.some(model => model.id === row.id)) continue
    const model = projectModel(kind, row)
    if (model) models.push(model)
  }
  return models
}

function projectModel(kind: NativeMediaKind, row: DoubaoImage | DoubaoVideo): NativeMediaModel | undefined {
  const { id, name } = row
  const availableRatios = doubaoRatios[kind].filter(value => row.ratios?.includes(value))
  if (!availableRatios.length) return undefined
  const controls: NativeMediaParameter[] = [{
    key: 'native_aspect_ratio', nativeKey: 'aspect_ratio', type: 'select', label: '比例', defaultValue: availableRatios[0],
    options: availableRatios.map(value => ({ value, label: value === 'auto' ? '自动' : value })),
  }]
  if (kind === 'image' && 'backgrounds' in row && Array.isArray(row.backgrounds)) {
    // Older Seedream versions have a ratio selector but no background field.
    if (row.backgrounds.length) {
      const backgrounds = [{ value: 'keep', label: '保留背景' }, { value: 'transparent', label: '透明背景' }]
        .filter(({ value }) => row.backgrounds.includes(value === 'keep' ? 'disable' : 'enable'))
      if (!backgrounds.length) return undefined
      controls.push({ key: 'native_background', nativeKey: 'background', type: 'select', label: '背景',
        defaultValue: backgrounds[0].value, options: backgrounds })
    }
    return { id, name, modes: ['text_to_image', 'image_edit'], maxReferences: 6,
      parameterNotice: '可添加参考图片。生成时会将参考图发送到豆包，并使用当前登录账号的额度。',
      parameters: { text_to_image: controls, image_edit: controls } }
  }
  if (kind === 'video' && 'durations' in row && Array.isArray(row.durations)) {
    const durations = videoDurations(id).filter(value => row.durations.includes(value))
    if (!durations.length) return undefined
    controls.push({ key: 'native_duration', nativeKey: 'duration', type: 'select', label: '时长(秒)',
      defaultValue: durations.includes(15) ? 15 : durations[0],
      options: durations.map(value => ({ value, label: `${value}s` })) })
    // A missing selector allows a prompt preference only. An explicitly locked
    // selector must never be turned into a list of selectable paid options.
    const resolutions = row.resolutions ?? ['480p', '720p', '1080p']
    if (resolutions.length) controls.push({
      key: 'native_resolution', nativeKey: row.resolutions ? 'resolution' : 'preferred_resolution',
      label: '清晰度',
      ...(!row.resolutions && { description: sourceText('promptResolutionHint') }),
      type: 'select', defaultValue: '',
      options: [{ value: '', label: sourceText('resolutionDefault') }, ...resolutions.map(value => ({ value, label: value }))],
    })
    const limits = doubaoVideoLimits(row)
    if (limits.maxReferences || limits.maxVideoReferences || limits.maxAudioReferences) {
      return { id, name, modes: ['text_to_video', 'image_to_video'], ...limits,
        parameterNotice: referenceNotice(limits),
        parameters: { text_to_video: controls, image_to_video: controls } }
    }
    // Old snapshots have an explicit zero, so the canvas can distinguish them
    // from current menus that offer text-only generation on this account.
    return { id, name, modes: ['text_to_video'],
      parameterNotice: '仅支持文字描述，使用豆包当前登录账号的生成额度。', parameters: { text_to_video: controls } }
  }
}
