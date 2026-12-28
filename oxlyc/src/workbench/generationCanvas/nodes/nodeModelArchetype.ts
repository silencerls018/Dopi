// NodeParameterControls 的模型/档案派生纯函数。
// 从 NodeParameterControls.tsx 抽出，供组件、InlineParameterBar、useNodeModelAutoSelect 共用（单一来源）。
import { dedupeModelOptions } from '../../../config/modelIdentity'
import { isDoubaoMediaVendor } from '../../../desktop/nativeMediaBridgeTypes'
import { buildModelSelectOptions, pickHealthiestProvider } from '../../common/useDedupedModelSelect'
import type { ModelOption } from '../../../config/models'
import { hasProtocolParameterControls, parseModelParameterControls } from '../../../config/modelCatalogMeta'
import {
  type DynamicModelControl,
  buildDynamicControls,
  buildEffectiveImageCatalogConfig,
  buildEffectiveVideoCatalogConfig,
} from './controls/parameterControlModel'
import { specializeArchetypeForVariant } from '../../../config/modelArchetypes'
import {
  archetypeModeParams,
  currentArchetypeMode,
  currentArchetypeVariant,
  normalizeArchetypeVariantMeta,
  resolveArchetypeForModel,
} from './controls/archetypeMeta'
import { translateModelDisplayText } from '../../../i18n/modelDisplayText'
import { isModelRecentlyAiling } from '../runner/modelHealthMemory'
import { imageDimensionControls } from './controls/imageControlPreferences'

/** Keep a connected provider's alias if its catalog does not contain the canonical base key. */
export function normalizeVariantForCatalog(meta: Record<string, unknown>, archetype: NonNullable<ReturnType<typeof resolveArchetypeForOption>>, options: readonly ModelOption[]) {
  if (!options.length) return null
  const patch = normalizeArchetypeVariantMeta(meta, archetype)
  if (!patch) return null
  const vendor = meta.modelVendor || meta.vendor
  const hasBase = options.some(option => (option.value === patch.modelKey || option.modelKey === patch.modelKey) && (!vendor || option.vendor === vendor))
  const hasCurrent = options.some(option => (option.value === meta.modelKey || option.modelKey === meta.modelKey) && (!vendor || option.vendor === vendor))
  if (hasBase || !hasCurrent) return patch
  if (JSON.stringify(meta.archetype) === JSON.stringify(patch.archetype)) return null
  return { ...patch, modelKey: String(meta.modelKey) }
}

export function chooseDefaultModelOption(
  options: readonly ModelOption[],
  isImageLike: boolean,
  isVideoLike: boolean,
  favorites: readonly string[] = [],
): ModelOption | undefined {
  const deduped = dedupeModelOptions([...options])
  const firstFavorite = buildModelSelectOptions(deduped, isModelRecentlyAiling, favorites).find(option => option.favorite)
  const favorite = deduped.find(model => model.canonicalId === firstFavorite?.value)
  if (favorite) return pickHealthiestProvider(favorite, isModelRecentlyAiling)?.option
  void isImageLike
  void isVideoLike
  // 优先选「认得的模型」（有内置档案 = 带真实模板参数，徽标「模板」）作默认，
  // 而不是盲取 options[0]。否则目录里排第一的可能是用户自接入、未识别的「通用」模型
  // （如 gemini-omni-video），图片节点一打开默认就是它、看不到 Seedream/nano-banana 等
  //真正的图片模型，给人「选不到图片模型」的错觉（修①，根因：默认选择没挑「好」的）。
  // 同时跳过「图生图/编辑」类（空节点默认它 = 没参考图就不能生成，生成钮一直灰）——
  // 新建空节点该默认到「文生图/文生视频」这类无需参考就能直接生成的模型。
  const needsReference = (option: ModelOption): boolean =>
    /image-to-image|img2img|i2i|image2video|edit|inpaint/i.test(
      `${option.value} ${option.modelKey || ''} ${option.modelAlias || ''}`,
    )
  // Enabling Doubao should not replace an existing default, unless explicitly favorited.
  const existing = options.filter(option => !isDoubaoMediaVendor(option.vendor))
  const defaults = existing.length ? existing : options
  const recognized = defaults.filter((option) => Boolean(resolveArchetypeForOption(option)))
  const runnable = recognized.filter((option) => !needsReference(option))
  // 健康避让（modelHealthMemory）：近 24h 连败 ≥2 的模型让出「自动默认」位——上游挂掉的模型
  // 不再霸占默认让新节点必死（2026-07-29 批量体检根治）。只影响自动默认（手动选择不拦）；
  // 全部候选都在避让期 → 回退原序，绝不空选。
  return (
    runnable.find((option) => !isModelRecentlyAiling(option.modelKey || option.value)) ||
    runnable[0] ||
    recognized[0] ||
    defaults[0]
  )
}

export function resolveArchetypeForOption(option: ModelOption | null) {
  return resolveArchetypeForModel({
    modelKey: option?.modelKey,
    modelAlias: option?.modelAlias,
    vendorKey: option?.vendor,
    meta: option?.meta,
  })
}

/**
 * 底部参数行要渲染的控件 —— 认得档案的模型用**当前模式**的标量参数（随模式变，如 HappyHorse
 * i2v 无比例）；认不出的走现有 flat catalog 解析。hook 与组件共用此函数，保证「算宽度」与「实际渲染」
 * 一致（单一来源）。
 */
export function resolveRenderedControls(
  option: ModelOption | null,
  meta: Record<string, unknown>,
  isImageLike: boolean,
  isVideoLike: boolean,
): DynamicModelControl[] {
  const archetype = resolveArchetypeForOption(option?.vendor === 'elevenlabs'
    ? { ...option, meta: { ...(option.meta as Record<string, unknown>), elevenLabsClone: meta.elevenLabsClone,
      elevenLabsSelectedVoice: meta.elevenLabsSelectedVoice, voice_id: meta.voice_id } } : option)
  if (archetype && !hasProtocolParameterControls(option?.meta)) {
    // 变体特化：选中变体可能收窄某 mode 的参数（如 Seedance fast 的 resolution 仅 480/720）。
    // 收窄发生在 params 这层，故先按 variantId 特化档案再取当前模式的 params。
    const specialized = specializeArchetypeForVariant(archetype, currentArchetypeVariant(archetype, meta)?.id)
    const mode = currentArchetypeMode(specialized, meta)
    const params = archetypeModeParams(mode, meta, (option?.meta as Record<string, unknown> | undefined)?.libtvSchema)
    return localizeDynamicControls(
      buildDynamicControls({
        parameterControls: isImageLike ? imageDimensionControls(params, specialized.id, mode.id, option?.meta, meta) : params,
        imageCatalogConfig: null,
        videoCatalogConfig: null,
        isImageLike,
        isVideoLike,
      }),
    )
  }
  return localizeDynamicControls(
    buildDynamicControls({
      parameterControls: parseModelParameterControls(option?.meta),
      imageCatalogConfig: buildEffectiveImageCatalogConfig(option?.meta),
      videoCatalogConfig: buildEffectiveVideoCatalogConfig(option?.meta),
      isImageLike,
      isVideoLike,
    }),
  )
}

function localizeDynamicControls(controls: DynamicModelControl[]): DynamicModelControl[] {
  return controls.map((control): DynamicModelControl => {
    if ('type' in control) {
      return {
        ...control,
        label: translateModelDisplayText(control.label),
        ...(control.description ? { description: translateModelDisplayText(control.description) } : {}),
        ...(control.placeholder ? { placeholder: translateModelDisplayText(control.placeholder) } : {}),
        options: control.options.map((option) => ({
          ...option,
          label: translateModelDisplayText(option.label),
        })),
      }
    }
    return {
      ...control,
      label: translateModelDisplayText(control.label),
      options: control.options.map((option) =>
        typeof option === 'string'
          ? translateModelDisplayText(option)
          : { ...option, label: translateModelDisplayText(option.label) },
      ),
    }
  })
}
