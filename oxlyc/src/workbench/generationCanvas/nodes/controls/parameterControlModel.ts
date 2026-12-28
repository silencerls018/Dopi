// 节点参数控件的**纯模型逻辑**（从 NodeParameterControls.tsx 抽出 —— Rule 12/M5：让组件文件净减、
// 关注点分离）。这里只有数据塑形：把 catalog/档案 meta 解析成可渲染的控件 / 参考槽描述，
// 不含 React、不碰 store。组件只负责把这些描述画出来 + 收事件。
import {
  formatVideoOptionLabel,
  parseModelParameterControls,
  parseImageModelCatalogConfig,
  parseVideoModelCatalogConfig,
  type ImageModelCatalogConfig,
  type ImageModelControlBinding,
  type ModelParameterControl,
  type VideoModelCatalogConfig,
  type VideoModelControlBinding,
} from '../../../../config/modelCatalogMeta'
import { normalizeOrientation, type Orientation } from '../../../../utils/orientation'
import { ASPECT_RATIO_KEYS, normalizeAspectRatioToWH, parseAspectRatioValue } from '../aspectRatio'
import { currentResultUrl } from '../../runner/referenceUrl'
import { applyImageControlPreferences, withImagePortraitOptions } from './imageControlPreferences'
import { parseImagePixelSize } from '../../../../../electron/shared/imagePortraitRatios'
import type { GenerationCanvasEdge, GenerationCanvasEdgeMode, GenerationCanvasNode } from '../../model/generationCanvasTypes'
import type { WorkbenchAssetDto } from '../../../api/assetUploadApi'

export type SelectOption = string | {
  value: string | number
  label: string
  priceLabel?: string
}

export type DurationOption = string | {
  value: string | number
  label: string
  priceLabel?: string
}

export type DynamicCatalogControl = {
  key: string
  label: string
  binding:
    | ImageModelControlBinding
    | VideoModelControlBinding
    | 'parameter'
  options: SelectOption[]
  defaultValue?: string | number | boolean
}

export type DynamicParameterControl = ModelParameterControl & {
  binding: 'parameter'
}

export type DynamicModelControl = (DynamicParameterControl | DynamicCatalogControl) & { imageRatio?: boolean }

export type ImageUrlGroup = 'first_frame' | 'last_frame' | 'reference'

export type ImageUrlSlot = {
  key: string
  label: string
  group: ImageUrlGroup
}

export type FrameSlotLabels = {
  firstFrame: string
  lastFrame: string
}

const FIRST_FRAME_KEY_FRAGMENTS = ['firstframe', 'firstimage', 'startframe', 'startimage', 'initialframe']
const LAST_FRAME_KEY_FRAGMENTS = ['lastframe', 'lastimage', 'endframe', 'endimage', 'finalframe']

function inferImageUrlGroup(key: string): ImageUrlGroup {
  const lower = key.toLowerCase().replace(/[-_]/g, '')
  if (FIRST_FRAME_KEY_FRAGMENTS.some((f) => lower.includes(f))) return 'first_frame'
  if (LAST_FRAME_KEY_FRAGMENTS.some((f) => lower.includes(f))) return 'last_frame'
  return 'reference'
}

// A param is an image-reference input if onboarding tagged it 'image-url',
// OR its key name clearly names an image URL (onboarding sometimes mis-tags
// these as plain text). Both buildImageUrlSlots (top reference boxes) and
// buildDynamicControls (bottom param row) use THIS predicate, so any given
// param lands in exactly one place — and it works for any model, not just the
// ones whose type was tagged correctly during onboarding.
const IMAGE_URL_KEY_FRAGMENTS = [
  'imageurl', 'imgurl', 'imageurls', 'inputurl', 'inputurls', 'inputimage', 'inputimg', 'imageinput',
  'referenceimage', 'refimage', 'initimage', 'sourceimage', 'sourceimg',
  'startimage', 'endimage', 'firstframe', 'lastframe', 'frameurl', 'photourl',
]
export function looksLikeImageUrlControl(control: ModelParameterControl): boolean {
  if (control.type === 'image-url') return true
  // Only ever promote a free-text param; never a select/number/boolean (those
  // are real value pickers, not image inputs).
  if (control.type !== 'text') return false
  const lower = control.key.toLowerCase().replace(/[-_]/g, '')
  return IMAGE_URL_KEY_FRAGMENTS.some((f) => lower.includes(f))
}

export function edgeModeForGroup(group: ImageUrlGroup): GenerationCanvasEdgeMode {
  if (group === 'first_frame') return 'first_frame'
  if (group === 'last_frame') return 'last_frame'
  return 'reference'
}

export function getEdgeSourceForSlot(
  group: ImageUrlGroup,
  edges: GenerationCanvasEdge[],
  targetNodeId: string,
): string {
  const mode = edgeModeForGroup(group)
  return edges.find((e) => e.target === targetNodeId && e.mode === mode)?.source || ''
}

export function buildImageUrlSlots(meta: unknown): ImageUrlSlot[] {
  const controls = parseModelParameterControls(meta)
  return controls
    .filter(looksLikeImageUrlControl)
    .map((c) => ({ key: c.key, label: c.label, group: inferImageUrlGroup(c.key) }))
}

function readComfyWorkflowBinding(meta: unknown): Record<string, unknown> | null {
  if (!meta || typeof meta !== 'object') return null
  const draft = (meta as Record<string, unknown>).comfyWorkflowImport
  if (!draft || typeof draft !== 'object') return null
  const binding = (draft as Record<string, unknown>).binding
  return binding && typeof binding === 'object' ? binding as Record<string, unknown> : null
}

export function buildComfyWorkflowImageUrlSlots(meta: unknown, labels: FrameSlotLabels): ImageUrlSlot[] | null {
  const binding = readComfyWorkflowBinding(meta)
  if (!binding) return null
  const slots: ImageUrlSlot[] = []
  if (typeof binding.firstFrameNodeId === 'string' && typeof binding.firstFrameInputKey === 'string') {
    slots.push({ key: 'firstFrameUrl', label: labels.firstFrame, group: 'first_frame' })
  }
  if (typeof binding.lastFrameNodeId === 'string' && typeof binding.lastFrameInputKey === 'string') {
    slots.push({ key: 'lastFrameUrl', label: labels.lastFrame, group: 'last_frame' })
  }
  return slots
}

export function shouldUseVideoFrameSlotFallback(input: {
  isVideoLike: boolean
  modelImageUrlSlots: readonly ImageUrlSlot[]
  comfyImageUrlSlots: ImageUrlSlot[] | null
  vendor?: string | null
}): boolean {
  if (!input.isVideoLike || input.modelImageUrlSlots.length > 0) return false
  // ComfyUI imported workflows are graph-defined. If their saved binding is absent
  // or says no frame inputs, guessing first+last-frame creates invalid requests.
  if (String(input.vendor || '').trim() === 'comfyui-local') return false
  return !input.comfyImageUrlSlots
}

export function imageCatalogReferenceSlot(config: ImageModelCatalogConfig | null): ImageUrlSlot[] {
  return config?.supportsReferenceImages
    ? [{ key: 'referenceImageUrl', label: '参考图', group: 'reference' }]
    : []
}

export function getSlotNodeRef(meta: Record<string, unknown>, paramKey: string): string {
  const direct = readMeta(meta, paramKey + '_nodeRef')
  if (direct) return direct
  if (paramKey === 'firstFrameUrl') return readMeta(meta, 'firstFrameRef')
  if (paramKey === 'lastFrameUrl') return readMeta(meta, 'lastFrameRef')
  if (paramKey === 'referenceImageUrl' || paramKey === 'imageUrl') return readMeta(meta, 'referenceImageRef')
  return ''
}

export function getSlotThumbUrl(meta: Record<string, unknown>, paramKey: string, nodes: GenerationCanvasNode[]): string {
  const direct = readMeta(meta, paramKey)
  if (direct) return direct
  const nodeRef = getSlotNodeRef(meta, paramKey)
  if (!nodeRef) return ''
  return resultPreviewUrl(nodes.find((n) => n.id === nodeRef))
}

const ASPECT_RATIO_ALIASES = ['aspect_ratio', 'aspectRatio', 'aspect', 'size', 'imageSize', 'videoSize', 'ratio', 'video_size', 'image_size', 'native_aspect_ratio', 'native_AspectRatio']
const DURATION_ALIASES = ['durationSeconds', 'videoDuration', 'duration', 'video_duration', 'length', 'clip_length']
const RESOLUTION_ALIASES = ['resolution', 'videoResolution', 'video_resolution', 'output_resolution', 'outputResolution']
// Also recognize fields left on a video node after disconnecting the old catalog.
export const VIDEO_DURATION_KEYS = [...DURATION_ALIASES, 'seconds', 'duration_seconds', 'native_duration']
export const VIDEO_RESOLUTION_KEYS = [...RESOLUTION_ALIASES, 'native_resolution']
const FORMAT_ALIASES = ['output_format', 'outputFormat', 'format', 'image_format']

function buildAliasMap(groups: string[][]): Record<string, string[]> {
  const map: Record<string, string[]> = {}
  for (const group of groups) {
    for (const key of group) {
      map[key] = group.filter((k) => k !== key)
    }
  }
  return map
}

const PARAMETER_CONTROL_BINDING_KEYS: Record<string, string[]> = buildAliasMap([
  ASPECT_RATIO_ALIASES,
  DURATION_ALIASES,
  RESOLUTION_ALIASES,
  FORMAT_ALIASES,
])

export function readMeta(meta: Record<string, unknown> | undefined, key: string): string {
  const value = meta?.[key]
  return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
}

/**
 * 节点 meta 里的当前模型寻址（modelKey + vendor 双键）。
 * 与模型选择器同一条 fallback 链的**唯一出处**——NodeParameterControls 与报错卡
 * （自定义调用入口）共用，防两处各抄一份后漂移（同 vendor 双键防误路由，见选择器注释）。
 */
export function nodeSelectedModelAddress(meta: Record<string, unknown> | undefined): {
  modelKey: string
  vendorKey: string
} {
  const modelKey =
    readMeta(meta, 'modelKey') || readMeta(meta, 'modelAlias') || readMeta(meta, 'imageModel') || readMeta(meta, 'videoModel')
  const vendorKey =
    readMeta(meta, 'modelVendor') ||
    readMeta(meta, 'vendor') ||
    readMeta(meta, 'imageModelVendor') ||
    readMeta(meta, 'videoModelVendor')
  return { modelKey, vendorKey }
}

function readStringArray(meta: unknown, key: string): string[] {
  if (!meta || typeof meta !== 'object') return []
  const value = (meta as Record<string, unknown>)[key]
  if (!Array.isArray(value)) return []
  return value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
}

function readDurationOptions(meta: unknown): DurationOption[] {
  if (!meta || typeof meta !== 'object') return []
  const value = (meta as Record<string, unknown>).durs
  if (!Array.isArray(value)) return []
  return value.flatMap((item): DurationOption[] => {
    if (!item || typeof item !== 'object') return []
    const record = item as Record<string, unknown>
    const value = typeof record.key === 'number' || typeof record.key === 'string' ? String(record.key) : ''
    const label = typeof record.label === 'string' ? record.label : value ? `${value}s` : ''
    return value && label ? [{ value, label }] : []
  })
}

function readDefaultParam(meta: unknown, key: string): string {
  if (!meta || typeof meta !== 'object') return ''
  const defaultParams = (meta as Record<string, unknown>).defaultParams
  if (!defaultParams || typeof defaultParams !== 'object') return ''
  const value = (defaultParams as Record<string, unknown>)[key]
  return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
}

export const resultPreviewUrl = currentResultUrl

export function assetUrl(asset: WorkbenchAssetDto): string {
  const data = asset.data && typeof asset.data === 'object' && !Array.isArray(asset.data)
    ? asset.data as Record<string, unknown>
    : {}
  const url = typeof data.url === 'string' ? data.url.trim() : ''
  if (url) return url
  const imageUrl = typeof data.imageUrl === 'string' ? data.imageUrl.trim() : ''
  if (imageUrl) return imageUrl
  return typeof data.thumbnailUrl === 'string' ? data.thumbnailUrl.trim() : ''
}

export function optionValue(option: SelectOption): string {
  return typeof option === 'string' ? option : String(option.value)
}

export function optionLabel(option: SelectOption): string {
  if (typeof option === 'string') return option || '自动'
  return formatVideoOptionLabel(option.label, option.priceLabel)
}

export function controlValueToString(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value)
  return ''
}

export function parseControlInput(control: ModelParameterControl, value: string): string | number | boolean | null {
  if (control.type === 'boolean') return value === 'true'
  if (control.type === 'number') {
    if (!value.trim()) return null
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  // select：按选中 option 的**声明类型**回类型（数值 option → 发整数，如 duration 离散枚举 4/8/12；
  // 字符串 option 如 "720p"/"16:9" 仍是字符串）。根治「duration 用 select 发字符串被 vendor 400」——
  // 既要离散合法值（select 不能输非法），又要整数传输（option value 为 number）。单源：option 自身的类型即真相。
  if (control.type === 'select') {
    const matched = control.options.find((o) => controlValueToString(o.value) === value)
    if (matched && typeof matched.value !== 'undefined') return matched.value
  }
  return value
}

export function controlInitialValue(control: ModelParameterControl, meta: Record<string, unknown>): string {
  const current = meta[control.key]
  if (typeof current !== 'undefined') return controlValueToString(current)
  if (typeof control.defaultValue !== 'undefined') return controlValueToString(control.defaultValue)
  if (control.optional) return ''
  const firstOption = control.options[0]
  return firstOption ? controlValueToString(firstOption.value) : ''
}

export function catalogControlInitialValue(control: DynamicCatalogControl, meta: Record<string, unknown>): string {
  const current = meta[control.key]
  if (typeof current !== 'undefined') return controlValueToString(current)
  if (typeof control.defaultValue !== 'undefined') return controlValueToString(control.defaultValue)
  const firstOption = control.options[0]
  return firstOption ? optionValue(firstOption) : ''
}

export function isParameterControl(control: DynamicModelControl): control is DynamicParameterControl {
  return control.binding === 'parameter'
}

function controlEquivalentKeys(key: string): string[] {
  return [key, ...(PARAMETER_CONTROL_BINDING_KEYS[key] || [])]
}

// A model may expose both ratio=9:16 and size=2K. Only deduplicate controls
// that actually describe the same parameter, regardless of declaration order.
function controlDisplayKeys(control: AspectControl): string[] {
  if (!ASPECT_RATIO_ALIASES.includes(control.key)) return controlEquivalentKeys(control.key)
  return isAspectControl(control) ? [control.key, 'aspect_ratio'] : [control.key]
}

function controlStoredKeys(control: DynamicModelControl): string[] {
  if (isParameterControl(control)) return controlEquivalentKeys(control.key)
  if (control.binding === 'aspectRatio') return [control.key, 'aspect_ratio', 'aspectRatio', 'aspect', 'size', 'imageSize']
  if (control.binding === 'imageSize') return [control.key, 'imageSize', 'size']
  if (control.binding === 'durationSeconds') return ['durationSeconds', 'videoDuration']
  if (control.binding === 'size') return [control.key, 'aspect_ratio', 'aspectRatio', 'videoSize', 'size', 'aspect']
  if (control.binding === 'resolution') return ['resolution', 'videoResolution']
  return [control.key]
}

function hasControlForAnyKey(existingKeys: Set<string>, keys: readonly string[]): boolean {
  return keys.some((key) => existingKeys.has(key))
}

function optionDefaultValue(options: readonly SelectOption[], preferred: string | number | boolean | undefined): string | number | boolean | undefined {
  if (typeof preferred !== 'undefined' && String(preferred).trim()) return preferred
  const firstOption = options[0]
  return typeof firstOption === 'undefined' ? undefined : optionValue(firstOption)
}

function optionListHasValues(options: readonly SelectOption[]): boolean {
  return options.length > 0
}

function catalogImageOptions(
  config: ImageModelCatalogConfig | null,
  source: 'aspectRatioOptions' | 'imageSizeOptions' | 'resolutionOptions',
): SelectOption[] {
  if (!config) return []
  if (source === 'aspectRatioOptions') return config.aspectRatioOptions
  if (source === 'resolutionOptions') return config.resolutionOptions
  return config.imageSizeOptions
}

function catalogVideoOptions(
  config: VideoModelCatalogConfig | null,
  source: 'durationOptions' | 'sizeOptions' | 'resolutionOptions' | 'orientationOptions',
): SelectOption[] {
  if (!config) return []
  if (source === 'durationOptions') return config.durationOptions
  if (source === 'resolutionOptions') return config.resolutionOptions
  if (source === 'orientationOptions') return config.orientationOptions
  return config.sizeOptions
}

function imageBindingDefaultValue(
  config: ImageModelCatalogConfig,
  binding: ImageModelControlBinding,
): string | undefined {
  if (binding === 'aspectRatio') return config.defaultAspectRatio
  if (binding === 'imageSize') return config.defaultImageSize
  return undefined
}

function videoBindingDefaultValue(
  config: VideoModelCatalogConfig,
  binding: VideoModelControlBinding,
): string | number | undefined {
  if (binding === 'durationSeconds') return config.defaultDurationSeconds
  if (binding === 'size') return config.defaultSize
  if (binding === 'resolution') return config.defaultResolution
  return config.defaultOrientation
}

function defaultImageCatalogControls(config: ImageModelCatalogConfig | null): DynamicCatalogControl[] {
  if (!config) return []
  const controls: DynamicCatalogControl[] = [
    {
      key: 'aspect_ratio',
      label: '比例',
      binding: 'aspectRatio',
      options: config.aspectRatioOptions,
      defaultValue: optionDefaultValue(config.aspectRatioOptions, config.defaultAspectRatio),
    },
    {
      key: 'resolution',
      label: '清晰度',
      binding: 'resolution',
      options: config.resolutionOptions,
      defaultValue: optionDefaultValue(config.resolutionOptions, undefined),
    },
  ]
  return controls.filter((control) => optionListHasValues(control.options))
}

function defaultVideoCatalogControls(config: VideoModelCatalogConfig | null): DynamicCatalogControl[] {
  if (!config) return []
  const controls: DynamicCatalogControl[] = [
    {
      key: 'durationSeconds',
      label: '时长',
      binding: 'durationSeconds',
      options: config.durationOptions,
      defaultValue: optionDefaultValue(config.durationOptions, config.defaultDurationSeconds),
    },
    {
      key: 'aspect_ratio',
      label: '画幅',
      binding: 'size',
      options: config.sizeOptions,
      defaultValue: optionDefaultValue(config.sizeOptions, config.defaultSize),
    },
    {
      key: 'resolution',
      label: '分辨率',
      binding: 'resolution',
      options: config.resolutionOptions,
      defaultValue: optionDefaultValue(config.resolutionOptions, config.defaultResolution),
    },
  ]
  return controls.filter((control) => optionListHasValues(control.options))
}

function explicitImageCatalogControls(config: ImageModelCatalogConfig | null): DynamicCatalogControl[] {
  if (!config) return []
  return config.controls.flatMap((control): DynamicCatalogControl[] => {
    const options = catalogImageOptions(config, control.optionSource)
    if (!options.length) return []
    return [{
      key: control.key,
      label: control.label,
      binding: control.binding,
      options,
      defaultValue: optionDefaultValue(options, imageBindingDefaultValue(config, control.binding)),
    }]
  })
}

function explicitVideoCatalogControls(config: VideoModelCatalogConfig | null): DynamicCatalogControl[] {
  if (!config) return []
  return config.controls.flatMap((control): DynamicCatalogControl[] => {
    const options = catalogVideoOptions(config, control.optionSource)
    if (!options.length) return []
    return [{
      key: control.key,
      label: control.label,
      binding: control.binding,
      options,
      defaultValue: optionDefaultValue(options, videoBindingDefaultValue(config, control.binding)),
    }]
  })
}

// A free-form text/number control with no options, no default, and no
// placeholder renders as an empty input box that carries no information and
// no action value (e.g. kie's `callBackUrl` plumbing param). Drop it from the
// node toolbar — boolean/select controls and anything with a default/options
// stay. (Rule 2: 没有行动价值的信息 = 噪音 = 删)
function isEmptyInputControl(control: ModelParameterControl): boolean {
  if (control.optional) return false
  if (control.type !== 'text' && control.type !== 'number') return false
  if (control.options.length > 0) return false
  const hasDefault = typeof control.defaultValue !== 'undefined' && String(control.defaultValue).trim() !== ''
  const hasPlaceholder = typeof control.placeholder === 'string' && control.placeholder.trim() !== ''
  return !hasDefault && !hasPlaceholder
}

function dedupeParamControls(controls: ModelParameterControl[]): ModelParameterControl[] {
  const usedKeys = new Set<string>()
  return controls.filter((control) => {
    const keys = controlDisplayKeys(control)
    if (hasControlForAnyKey(usedKeys, keys)) return false
    keys.forEach((k) => usedKeys.add(k))
    return true
  })
}

export function buildDynamicControls(input: {
  parameterControls: ModelParameterControl[]
  imageCatalogConfig: ImageModelCatalogConfig | null
  videoCatalogConfig: VideoModelCatalogConfig | null
  isImageLike: boolean
  isVideoLike: boolean
}): DynamicModelControl[] {
  const paramControls = dedupeParamControls(
    // image-url-like params render as reference boxes at the top (buildImageUrlSlots),
    // so they must NOT also appear in the bottom value row.
    input.parameterControls.filter((c) => !looksLikeImageUrlControl(c) && !isEmptyInputControl(c)),
  )
  const controls: DynamicModelControl[] = paramControls.map((control) => ({
    ...control,
    binding: 'parameter',
  }))
  const usedKeys = new Set(controls.flatMap(controlDisplayKeys))
  const catalogControls = input.isImageLike
    ? [
        ...explicitImageCatalogControls(input.imageCatalogConfig),
        ...defaultImageCatalogControls(input.imageCatalogConfig),
      ]
    : input.isVideoLike
      ? [
          ...explicitVideoCatalogControls(input.videoCatalogConfig),
          ...defaultVideoCatalogControls(input.videoCatalogConfig),
        ]
      : []

  catalogControls.forEach((control) => {
    const keys = controlDisplayKeys(control)
    if (hasControlForAnyKey(usedKeys, keys)) return
    controls.push(control)
    keys.forEach((key) => usedKeys.add(key))
  })
  if (!input.isImageLike) return controls
  return applyImageControlPreferences(controls).map(control => withImagePortraitOptions(control, isAspectControl(control)))
}

function defaultPatchForParameterControl(control: ModelParameterControl): Record<string, unknown> {
  if (typeof control.defaultValue === 'undefined') return {}
  return { [control.key]: control.defaultValue }
}

export function defaultPatchForCatalogControl(control: DynamicCatalogControl): Record<string, unknown> {
  const value = optionDefaultValue(control.options, control.defaultValue)
  if (typeof value === 'undefined') return {}
  if (control.binding === 'aspectRatio') {
    return {
      [control.key]: value,
      aspect_ratio: value,
      aspectRatio: value,
      aspect: value,
      size: value,
      imageSize: value,
    }
  }
  if (control.binding === 'imageSize') {
    return {
      [control.key]: value,
      imageSize: value,
      size: value,
    }
  }
  if (control.binding === 'durationSeconds') {
    const durationSeconds = Number(value)
    return Number.isFinite(durationSeconds)
      ? { [control.key]: durationSeconds, durationSeconds, videoDuration: durationSeconds }
      : {}
  }
  if (control.binding === 'size') {
    const nextSize = String(value).trim().replace(/\s+/g, '')
    return {
      [control.key]: nextSize,
      aspect_ratio: nextSize,
      aspectRatio: nextSize,
      videoSize: nextSize,
      size: nextSize,
      aspect: nextSize,
    }
  }
  if (control.binding === 'resolution') {
    return {
      [control.key]: value,
      resolution: value,
      videoResolution: value,
    }
  }
  if (control.binding === 'orientation') {
    return { [control.key]: normalizeOrientation(value as Orientation) }
  }
  return { [control.key]: value }
}

export function defaultPatchForControls(controls: readonly DynamicModelControl[]): Record<string, unknown> {
  return controls.reduce<Record<string, unknown>>((acc, control) => ({
    ...acc,
    ...(isParameterControl(control)
      ? defaultPatchForParameterControl(control)
      : defaultPatchForCatalogControl(control)),
  }), {})
}

/** Initial model selection fills missing values and carries explicit MCP/legacy aliases into the model's keys. */
export function initialPatchForControls(
  controls: readonly DynamicModelControl[],
  meta: Record<string, unknown>,
): Record<string, unknown> {
  return Object.fromEntries(Object.entries(defaultPatchForControls(controls)).map(([key, fallback]) => {
    const control = controls.find(item => item.key === key)
    const storedKey = controlEquivalentKeys(key).find(candidate => {
      if (meta[candidate] === undefined) return false
      if (!control || candidate === key || !ASPECT_RATIO_ALIASES.includes(key)) return true
      return isAspectControl(control) && !!aspectControlChoice(control, meta[candidate])
    })
    return [key, storedKey === undefined ? fallback : meta[storedKey]]
  }))
}

/**
 * 视频比例默认覆盖（2026-07-17 用户拍板：视频首选 16:9，输入全竖才 9:16——档案声明的默认让位于
 * 这条产品规则）。在 controls 里找比例控件，匹配 preferred 的等价选项（normalize 后同 W:H），
 * 生成写入 patch（含比例多键同步）。模型没有等价档位（如只有 1:1）→ 返回空，保留档案默认。
 */
export function videoAspectDefaultPatch(
  controls: readonly DynamicModelControl[],
  preferred: '16:9' | '9:16',
): Record<string, unknown> {
  // Preserve the native client's automatic ratio until the user selects a preset.
  if (controls.some(control => control.key === 'native_aspect_ratio')) return {}
  return modelAspectRatioPatch(controls, preferred)
}

type AspectControl = DynamicModelControl | ModelParameterControl

function aspectOption(value: unknown, label?: string): string | null {
  const ratio = normalizeAspectRatioToWH(value) ?? normalizeAspectRatioToWH(label)
  return typeof ratio === 'string' ? ratio.replace(/\s/g, '').replace('：', ':') : null
}

export function isAspectControl(control: AspectControl): boolean {
  if ('imageRatio' in control && control.imageRatio) return true
  const bound = 'binding' in control && (control.binding === 'aspectRatio' || control.binding === 'size')
  if (!bound && !ASPECT_RATIO_KEYS.some(key => key === control.key)) return false
  // Some providers also use size/image_size for resolution tiers, e.g. "auto", "2K".
  return !/size/i.test(control.key) || control.options.some(option =>
    typeof option === 'string' ? aspectOption(option) : aspectOption(option.value, option.label))
}

function aspectChoice(key: string, value: unknown, label?: string): string | null {
  const ratio = aspectOption(value, label)
  if (ratio) return ratio
  if (/^(auto|adaptive)$/i.test(String(value)) || ((key === 'codex_prompt_aspect_ratio' || key === 'native_size') && value === '')) return 'auto'
  return /size/i.test(key) ? parseImagePixelSize(value)?.ratio ?? null : null
}

/** Prefer the declared ratio, including a 9:16 label on a provider-specific value. */
export function aspectControlChoice(control: AspectControl, value: unknown): string | null {
  if (!isAspectControl(control) || value == null) return null
  if (value === '' && 'imageRatio' in control && control.imageRatio && 'optional' in control && control.optional) return 'auto'
  const option = control.options.find(item => (typeof item === 'string' ? item : String(item.value)) === String(value))
  return aspectChoice(control.key, value, typeof option === 'string' ? option : option?.label)
}

function imageRatioGuide(control: AspectControl, value: unknown) {
  const option = control.options.find(item => typeof item !== 'string' && item.value === value)
  return option && typeof option !== 'string' && 'automaticRatio' in option
    ? { key: control.key, ratio: value, auto: option.automaticRatio } : undefined
}

/** Keep the provider's actual key/value intact. The canvas mirror is for shape and cross-model selection. */
export function manualAspectPatch(control: AspectControl, value: unknown): Record<string, unknown> | null {
  const choice = aspectControlChoice(control, value)
  if (!choice) return null
  return {
    aspect_ratio: control.key === 'aspect_ratio' ? value : choice === 'auto' ? null : choice,
    aspect_ratio_user_set: true,
    imageRatioGuide: imageRatioGuide(control, value),
    pendingAspectRatio: undefined,
  }
}

/** 按模型真实控件及选项编码写入比例；不支持时返回空，不伪造仅影响外观的参数。 */
export function modelAspectRatioPatch(
  controls: readonly DynamicModelControl[],
  preferred: string | number,
): Record<string, unknown> {
  const target = aspectOption(preferred) ?? preferred
  for (const control of controls) {
    if (!isAspectControl(control)) continue
    const matched = control.options.find(option => {
      const choice = typeof option === 'string' ? aspectChoice(control.key, option)
        : aspectChoice(control.key, option.value, option.label)
      return typeof target === 'number' ? parseAspectRatioValue(choice) === target : choice === target
    })
    if (matched === undefined) continue
    const value = typeof matched === 'string' ? matched : matched.value
    const patch = isParameterControl(control)
      ? { [control.key]: value }
      : defaultPatchForCatalogControl({ ...control, defaultValue: value })
    const ratio = aspectControlChoice(control, value)
    if (control.key !== 'aspect_ratio') patch.aspect_ratio = ratio === 'auto' ? null : ratio
    const guide = imageRatioGuide(control, value)
    if (guide) patch.imageRatioGuide = guide
    return patch
  }
  return {}
}

export function removePreviousControlParams(
  meta: Record<string, unknown>,
  controls: readonly DynamicModelControl[],
): Record<string, unknown> {
  const removable = new Set(controls.flatMap(controlStoredKeys))
  removable.add('imageRatioGuide')
  return Object.fromEntries(
    Object.entries(meta).filter(([key]) => !removable.has(key)),
  )
}

export function buildEffectiveImageCatalogConfig(meta: unknown): ImageModelCatalogConfig | null {
  const parsed = parseImageModelCatalogConfig(meta)
  if (parsed) return parsed
  const legacySizes = readStringArray(meta, 'sizes')
  if (!legacySizes.length) return null
  const defaultImageSize = readDefaultParam(meta, 'size')
  return {
    ...(defaultImageSize ? { defaultImageSize } : {}),
    aspectRatioOptions: [],
    imageSizeOptions: legacySizes.map((value) => ({ value, label: value })),
    resolutionOptions: [],
    controls: [{ key: 'size', label: '比例', binding: 'aspectRatio', optionSource: 'imageSizeOptions' }],
  }
}

export function buildEffectiveVideoCatalogConfig(meta: unknown): VideoModelCatalogConfig | null {
  const parsed = parseVideoModelCatalogConfig(meta)
  if (parsed) return parsed
  const legacyRatios = readStringArray(meta, 'ratios')
  const legacyDurations = readDurationOptions(meta).flatMap((option) => {
    const rawValue = typeof option === 'string' ? option : String(option.value)
    const value = Number(rawValue)
    if (!Number.isFinite(value) || value <= 0) return []
    return [{ value: Math.trunc(value), label: typeof option === 'string' ? `${Math.trunc(value)}s` : option.label }]
  })
  const legacyResolutions = readStringArray(meta, 'resolutions')
  if (!legacyRatios.length && !legacyDurations.length && !legacyResolutions.length) return null
  const defaultDuration = Number(readDefaultParam(meta, 'duration'))
  const defaultSize = readDefaultParam(meta, 'ratio')
  const defaultResolution = readDefaultParam(meta, 'resolution')
  return {
    ...(Number.isFinite(defaultDuration) && defaultDuration > 0 ? { defaultDurationSeconds: Math.trunc(defaultDuration) } : {}),
    ...(defaultSize ? { defaultSize } : {}),
    ...(defaultResolution ? { defaultResolution } : {}),
    durationOptions: legacyDurations,
    sizeOptions: legacyRatios.map((value) => ({ value, label: value })),
    resolutionOptions: legacyResolutions.map((value) => ({ value, label: value })),
    orientationOptions: [],
    controls: [
      { key: 'durationSeconds', label: '时长', binding: 'durationSeconds', optionSource: 'durationOptions' },
      { key: 'aspect_ratio', label: '画幅', binding: 'size', optionSource: 'sizeOptions' },
      { key: 'resolution', label: '分辨率', binding: 'resolution', optionSource: 'resolutionOptions' },
    ],
  }
}

export function buildModelControls(meta: unknown, isImageLike: boolean, isVideoLike: boolean): DynamicModelControl[] {
  return buildDynamicControls({
    parameterControls: parseModelParameterControls(meta),
    imageCatalogConfig: buildEffectiveImageCatalogConfig(meta),
    videoCatalogConfig: buildEffectiveVideoCatalogConfig(meta),
    isImageLike,
    isVideoLike,
  })
}
