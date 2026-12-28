import React from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../../utils/cn'
import { getDesktopActiveProjectId } from '../../../desktop/activeProject'
import {
  deriveGenerationModelCatalogStatus,
  useGenerationModelOptionsState,
} from '../adapters/modelOptionsAdapter'
import { type ModelParameterControl } from '../../../config/modelCatalogMeta'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import {
  getGenerationNodeExecutionKind,
  isImageLikeGenerationNodeKind,
  isVideoLikeGenerationNodeKind,
} from '../model/generationNodeKinds'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { importWorkbenchLocalAssetFile } from '../../api/assetUploadApi'
import { comfyWorkflowTakesPrompt } from '../runner/promptRequirement'
import {
  type DynamicCatalogControl,
  type ImageUrlSlot,
  assetUrl,
  buildEffectiveImageCatalogConfig,
  buildComfyWorkflowImageUrlSlots,
  buildImageUrlSlots,
  defaultPatchForCatalogControl,
  videoAspectDefaultPatch,
  edgeModeForGroup,
  getEdgeSourceForSlot,
  getSlotNodeRef,
  getSlotThumbUrl,
  imageCatalogReferenceSlot,
  manualAspectPatch,
  nodeSelectedModelAddress,
  parseControlInput,
  readMeta,
  resultPreviewUrl,
  shouldUseVideoFrameSlotFallback,
} from './controls/parameterControlModel'
import {
  type ArchetypeArraySlot,
  applyArchetypeModeSwitch,
  applyArchetypeVariantSwitch,
  archetypeModeArraySlots,
  archetypeModeChoices,
  archetypeModeSlotReachByKey,
  archetypeModeSlots,
  archetypeModeSourceVideoSlot,
  archetypeVariantChoices,
  currentArchetypeMode,
  currentArchetypeVariant,
  readArchetypeArray,
  referenceInputMode,
  referenceSlotStorage,
} from './controls/archetypeMeta'
import { referencePanelSlot, resolveReferencePanel } from './referenceNumbering'
import { moveMusicVideo } from '../runner/musicVideoSequence'
import { addAssetUrlToNode } from './nodeAssetWrite'
import { removePanelReference } from './removePanelReference'
import { getActiveCanvasGestureContext, withCanvasGestureContext } from '../events/canvasGestureContext'
import { useChannelCreateBody } from './controls/useChannelCreateBody'
import { translateModelDisplayText } from '../../../i18n/modelDisplayText'
import { specializeArchetypeForVariant } from '../../../config/modelArchetypes'
import ModeBar from './controls/ModeBar'
import AssetReference, { type AssetSlot } from '../../assets/AssetReference'
import type { AssetRef } from '../../assets/assetTypes'
import { moveArrayItem } from '../../assets/assetTypes'
import { showInfoToast } from '../../../utils/showInfoToast'
import InlineParameterBar from './InlineParameterBar'
import { parameterGroup } from './groupedParameterModel'
import type { GenerationVariantCount } from './generationVariantCount'
import { useNodeModelAutoSelect } from './useNodeModelAutoSelect'
import { resolveArchetypeForOption, resolveRenderedControls } from './nodeModelArchetype'
import { enforceVideoDurationControl } from './controls/videoDurationPolicy'
import {
  buildAspectRatioNodePatch,
  type ComposerAttachmentSide,
} from './nodeSizing'
import {
  ASPECT_RATIO_KEYS,
  collectInputAspectRatios,
  normalizeAspectRatioToWH,
  parseAspectRatioValue,
  preferredVideoAspect,
} from './aspectRatio'
import { buildNodeModelChange, videoVariantChange } from './buildNodeModelChangePatch'
import { videoAdjustmentMessage } from './videoAdjustmentMessage'
import { rememberNodeGenerationChoice } from './nodeGenerationMemory'
import { planCanvasAssetReference } from './planCanvasAssetReference'
import { resolveReferenceAsset } from './resolveAssetPick'
import { archetypeForNode } from '../agent/referenceEdgeCapability'
import { inlineReferencePresentation } from './inlineReferencePresentation'
import { AssetThumbnail } from '../../../media/AssetThumbnail'
import { useModelFavorites } from '../../common/modelFavorites'
import { buildAutomaticComposerModelPatch, needsAutomaticComposerModel, resolveComposerModelOption } from './composerModelSelection'

type NodeParameterControlsProps = {
  node: GenerationCanvasNode
  section?: 'all' | 'references' | 'parameters' | 'model' | 'controls'
  /** 点参考 tile → 在描述框光标处插入 @ 引用 chip(主路径,由 composer 注入 editor 命令)。 */
  onInsertMention?: (url: string) => void
  /** 当前 composer 连在节点哪条边；比例切换用它保持同一连接锚点。 */
  composerAttachmentSide?: ComposerAttachmentSide
  parameterPortalTarget?: HTMLElement
  browseAllRequest?: number
  inline?: boolean
  quantity?: GenerationVariantCount
  onQuantityChange?: (value: GenerationVariantCount) => void
  quantityDisabled?: boolean
  /**
   * 只读展示（节点折叠态预览）：参考栏与展开态**画同一套**（同顺序/同编号/同图标），
   * 只是不弹选择器、不许删、不许拖——同一节点在两种状态必须是同一种显示。
   */
  readOnly?: boolean
  /** 只读态点参考块时回调（折叠态用来激活编辑器）。 */
  onReferenceActivate?: () => void
}

export default function NodeParameterControls({
  node,
  section = 'all',
  onInsertMention,
  composerAttachmentSide = 'bottom',
  parameterPortalTarget,
  browseAllRequest = 0,
  inline = false,
  quantity = 1,
  onQuantityChange,
  quantityDisabled,
  readOnly = false,
  onReferenceActivate,
}: NodeParameterControlsProps): React.JSX.Element | null {
  const { t } = useTranslation()
  const nodes = useGenerationCanvasStore((state) => state.nodes)
  const edges = useGenerationCanvasStore((state) => state.edges)
  const updateNode = useGenerationCanvasStore((state) => state.updateNode)
  const updateEdgeMode = useGenerationCanvasStore((state) => state.updateEdgeMode)
  const storeConnectNodes = useGenerationCanvasStore((state) => state.connectNodes)
  const storeDisconnectEdge = useGenerationCanvasStore((state) => state.disconnectEdge)
  const modelOptionsState = useGenerationModelOptionsState(node.kind)
  const modelOptions = modelOptionsState.options
  const favorites = useModelFavorites()
  const modelCatalogStatus = deriveGenerationModelCatalogStatus(node.kind, modelOptionsState)
  const meta = React.useMemo<Record<string, unknown>>(() => node.meta || {}, [node.meta])
  const [uploadingSlotKey, setUploadingSlotKey] = React.useState('')
  const [uploadError, setUploadError] = React.useState('')
  // 统一的「哪个槽的选择器展开」(单/数组共用一个,P1 归一)+ 数组/源视频上传中标记。
  const [openSlotKey, setOpenSlotKey] = React.useState('')
  const [uploadingArrayKey, setUploadingArrayKey] = React.useState('')
  const isImageLike = isImageLikeGenerationNodeKind(node.kind)
  const isVideoLike = isVideoLikeGenerationNodeKind(node.kind)
  // 文本和音频也使用同一套选择器。
  const isGenerationNode = isImageLike || Boolean(getGenerationNodeExecutionKind(node.kind))

  // 模型寻址链单源在 parameterControlModel.nodeSelectedModelAddress（报错卡自定义调用入口共用）。
  // 必须带上节点存的 vendor 寻址：两个中转站可提供同名 modelKey，裸身份匹配永远命中数组首条
  // （最新接入那家），下方 vendor 同步 effect 会跟着把 meta.vendor 改写过去——用户锁定被静默翻家。
  const { modelKey: selectedModelValue } = nodeSelectedModelAddress(meta)
  const selectedModelOption = resolveComposerModelOption(node, modelOptions, favorites)
  const modelNode = React.useMemo(() => selectedModelOption && needsAutomaticComposerModel(meta)
    ? { ...node, ...buildAutomaticComposerModelPatch(node, selectedModelOption, modelOptions, nodes, edges) }
    : node, [node, selectedModelOption, modelOptions, meta, nodes, edges])
  const panel = React.useMemo(() => section === 'references' || section === 'all'
    ? resolveReferencePanel(modelNode, nodes, edges) : undefined, [section, modelNode, nodes, edges])
  const displayNode = panel?.target ?? modelNode
  const displayMeta = displayNode.meta || meta
  // 认得的模型 → 内置档案（供应商无关）；驱动模式分段切换 + 当前模式的槽/参数。认不出 → null（走 flat）。
  // 目录暂未加载或渠道不可用不代表参考边消失；与未选中态/生成解析器使用同一份已存档案。
  const archetype = resolveArchetypeForOption(selectedModelOption) || archetypeForNode(node)
  // 变体特化：选中变体可能收窄某 mode 的参数（如 Seedance fast 的 resolution 仅 480/720）——
  // 槽/参数全由特化后的档案派生，保证 UI 选项与发送一致。无 variants → 原样（零开销）。
  const variantChoices = archetype ? archetypeVariantChoices(archetype) : []
  const activeVariantId = archetype ? currentArchetypeVariant(archetype, displayMeta)?.id || '' : ''
  const effectiveArchetype = archetype ? specializeArchetypeForVariant(archetype, activeVariantId) : null
  const activeMode = effectiveArchetype ? currentArchetypeMode(effectiveArchetype, displayMeta) : null
  const archMode = effectiveArchetype && panel ? referenceInputMode(effectiveArchetype, displayMeta) : activeMode
  React.useEffect(() => { setOpenSlotKey('') }, [archMode?.id])
  const imageCatalogConfig = archetype ? null : buildEffectiveImageCatalogConfig(selectedModelOption?.meta)
  const renderedControls = resolveRenderedControls(selectedModelOption, displayMeta, isImageLike, isVideoLike)
    .map((control) => isVideoLike && 'type' in control ? enforceVideoDurationControl(control) : control)

  const hasNativeCount = renderedControls.some(control => parameterGroup(control) === 'count')
  // Native provider count already requests multiple results. Do not multiply it by canvas variants.
  React.useEffect(() => {
    if (inline && section === 'parameters' && hasNativeCount && quantity !== 1) onQuantityChange?.(1)
  }, [inline, section, hasNativeCount, quantity, onQuantityChange])

  // ── 渠道诚实：档案声明的槽 × **这条渠道真发得出的键** ──────────────────────────────
  // UI 能力由档案声明（供应商无关），发得出什么由渠道 mapping 决定；此前两者只在「点生成那一刻」
  // 才对账，于是用户连好参考、切到「全能参考」、点了生成才被拒。这里提前算出来，发不出的槽不显示、
  // 只带得动 1 张的槽如实收成 1 张。判据与第三闸同一套（referenceReachability），不另起一份。
  // 拿不到 body（老 preload / 查不到 mapping）→ 空表 → 一律不收窄，绝不因为查不到就藏用户的槽。
  const channelCreateBody = useChannelCreateBody(
    selectedModelOption?.vendor ?? '',
    selectedModelOption?.value ?? '',
    (archMode?.transportTaskKind ?? effectiveArchetype?.transportTaskKind ?? '') as string,
  )
  const slotReachByKey = React.useMemo(
    () => (archMode && channelCreateBody ? archetypeModeSlotReachByKey(archMode, channelCreateBody) : {}),
    [archMode, channelCreateBody],
  )

  // P1 单一真相源：所有 meta 增量 patch 都从 store 读**最新** meta 再 spread，绝不基于渲染快照 prop
  // `node.meta`（那是第二份真相源）。连边赋图 + 紧接改参数等「先后两次写」时，读快照会让后写覆盖前写
  // (lost-update 竞态)。updateNode 是整体替换 meta（Object.assign 浅替换），故必须在此处自己合并最新值。
  const getLatestMeta = (): Record<string, unknown> =>
    useGenerationCanvasStore.getState().nodes.find((n) => n.id === node.id)?.meta || {}

  const updateMeta = (patch: Record<string, unknown>) => {
    updateNode(node.id, {
      meta: { ...getLatestMeta(), ...patch },
    })
  }

  const updateAspectRatioMeta = (patch: Record<string, unknown>, targetRatio: number | null) => {
    const latest = useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === node.id)
    if (!latest) return
    const nextMeta = { ...(latest.meta || {}), ...patch }
    updateNode(
      node.id,
      buildAspectRatioNodePatch(latest, nextMeta, targetRatio, composerAttachmentSide),
    )
  }

  const handleModelChange = (value: string, vendor?: string) => {
    const state = useGenerationCanvasStore.getState()
    const latestNode = state.nodes.find((candidate) => candidate.id === node.id) || node
    const change = buildNodeModelChange({
      node: latestNode,
      nodes: state.nodes,
      edges: state.edges,
      modelOptions,
      value,
      vendor,
    })
    updateNode(node.id, { meta: change.meta })
    rememberNodeGenerationChoice(node.kind, getLatestMeta(), modelOptions)
    if (change.adjustments.length) showInfoToast(videoAdjustmentMessage([change.adjustments]))
    else if (change.meta.pendingAspectRatio) {
      showInfoToast(t('generationCommon.parameters.unsupportedAspect', { ratio: change.meta.pendingAspectRatio }))
    }
  }

  useNodeModelAutoSelect({
    node,
    meta,
    modelOptions,
    selectedModelValue,
    selectedModelOption,
    archetype,
    isGenerationNode: isGenerationNode && !modelOptionsState.loading,
    isImageLike,
    isVideoLike,
    updateNode,
  })

  // 连边联动（2026-07-17 用户拍板）：视频比例产品默认 = 首选 16:9、已连输入**全竖**才 9:16。
  // 源文件的实测尺寸可能晚于连线到达。只在默认画幅发生变化时联动。
  const preferred = isVideoLike && !readOnly && meta.aspect_ratio_user_set !== true
    ? preferredVideoAspect(collectInputAspectRatios(node.id, edges, nodes)) : null
  React.useEffect(() => {
    if (!preferred) return
    const latest = getLatestMeta()
    if (latest.aspect_ratio_user_set === true || latest.pendingAspectRatio) return
    const current = ((): string | null => {
      for (const key of ASPECT_RATIO_KEYS) {
        const wh = normalizeAspectRatioToWH(String(latest[key] ?? ''))
        if (wh) return wh
      }
      return null
    })()
    if (current === preferred) return
    const patch = videoAspectDefaultPatch(renderedControls, preferred)
    if (Object.keys(patch).length > 0) updateMeta(patch)
    // renderedControls/updateMeta 每渲染重建，入 deps 会令 effect 每次 meta 写都重跑；
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preferred, selectedModelValue, activeMode?.id, node.id])

  if (!isGenerationNode) return null

  const handleControlChange = (control: ModelParameterControl | DynamicCatalogControl, value: string) => {
    const parsed = 'type' in control ? parseControlInput(control, value) : value
    const patch: Record<string, unknown> = 'type' in control
      ? { [control.key]: parsed }
      : defaultPatchForCatalogControl({ ...control, defaultValue: value })
    if (isVideoLike && parameterGroup(control) === 'duration') patch.videoDurationFromTitle = false
    if ('type' in control && control.key === 'voice_id') patch.elevenLabsVoiceMode = 'existing'
    const aspect = manualAspectPatch(control, parsed)
    if (aspect) {
      updateAspectRatioMeta({ ...patch, ...aspect }, parseAspectRatioValue(aspect.aspect_ratio))
    } else {
      updateMeta(patch)
    }
    rememberNodeGenerationChoice(node.kind, getLatestMeta(), modelOptions, control)
  }

  // 切生成方式：只改 modeId，参考值全局保留（切回照片还在）；互斥发生在传输投影。
  const handleModeSwitch = (modeId: string) => {
    if (!archetype) return
    updateNode(node.id, { meta: applyArchetypeModeSwitch(getLatestMeta(), archetype, modeId) })
    setOpenSlotKey('')
  }

  // 切型号变体：只改 variantId（正交轴，不动模式/参考值）。决定实际发请求的 model + 参数收窄。
  const handleVariantSwitch = (variantId: string) => {
    if (!archetype) return
    const latest = { ...node, meta: getLatestMeta() }
    const next = applyArchetypeVariantSwitch(latest.meta, archetype, variantId)
    const change = videoVariantChange(latest, next, selectedModelOption, preferred ?? '16:9')
    updateNode(node.id, { meta: change.meta })
    if (change.adjustments.length) showInfoToast(videoAdjustmentMessage([change.adjustments]))
    rememberNodeGenerationChoice(node.kind, getLatestMeta(), modelOptions)
    setOpenSlotKey('')
  }

  // ── C3 数组参考槽（全能参考，meta-only）：append / remove / 上传，写 node.meta[metaKey] 数组 ──
  const setArrayValue = (metaKey: string, next: string[]) => updateMeta({ [metaKey]: next })
  const handleArrayAdd = (slot: ArchetypeArraySlot, url: string) => {
    const result = addAssetUrlToNode(node.id, slot, url)
    if (result.status === 'full') showInfoToast(t('generationCommon.parameters.referenceFull', { max: result.max }))
    if (result.status === 'added') setOpenSlotKey('')
  }
  const handleArrayUpload = async (slot: ArchetypeArraySlot, file: File | null | undefined) => {
    if (!file) return
    setUploadingArrayKey(slot.metaKey)
    setUploadError('')
    try {
      const uploaded = await importWorkbenchLocalAssetFile(file, file.name || slot.label, {
        ownerNodeId: node.id,
        taskKind: 'image_edit',
      })
      const url = assetUrl(uploaded)
      if (!url) throw new Error(t('generationCommon.parameters.missingAssetUrl'))
      handleArrayAdd(slot, url)
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : String(error))
    } finally {
      setUploadingArrayKey('')
    }
  }

  // D3 源视频单槽（video-edit）：上传一个视频 → 写 meta.sourceVideoUrl（传输映射成 video_url）。
  const handleSourceVideoUpload = async (metaKey: string, file: File | null | undefined) => {
    if (!file) return
    setUploadingArrayKey(metaKey)
    setUploadError('')
    try {
      const uploaded = await importWorkbenchLocalAssetFile(
        file,
        file.name || t('generationCommon.parameters.sourceVideo'),
        { ownerNodeId: node.id, taskKind: 'image_edit' },
      )
      const url = assetUrl(uploaded)
      if (!url) throw new Error(t('generationCommon.parameters.missingVideoUrl'))
      updateMeta({ [metaKey]: url })
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : String(error))
    } finally {
      setUploadingArrayKey('')
    }
  }
  const handleSlotAssignment = (slot: ImageUrlSlot, newSourceNodeId: string) => {
    const targetMode = edgeModeForGroup(slot.group)
    if (!newSourceNodeId) {
      const existingEdge = edges.find((e) => e.target === node.id && e.mode === targetMode)
      if (existingEdge) storeDisconnectEdge(existingEdge.id)
      const clearPatch: Record<string, unknown> = { [slot.key]: null, [slot.key + '_nodeRef']: null }
      if (slot.group === 'first_frame') {
        clearPatch.firstFrameUrl = null
        clearPatch.firstFrameRef = null
      }
      if (slot.group === 'last_frame') {
        clearPatch.lastFrameUrl = null
        clearPatch.lastFrameRef = null
      }
      if (slot.group === 'reference') {
        clearPatch.referenceImages = []
        clearPatch.referenceImageUrl = null
        clearPatch.referenceImageRef = null
      }
      updateNode(node.id, { meta: { ...getLatestMeta(), ...clearPatch } })
      setOpenSlotKey('')
      return
    }
    const existingFromSource = edges.find((e) => e.source === newSourceNodeId && e.target === node.id)
    if (existingFromSource) {
      if (existingFromSource.mode !== targetMode) updateEdgeMode(existingFromSource.id, targetMode)
    } else {
      storeConnectNodes(newSourceNodeId, node.id, targetMode)
    }
    const conflictEdge = edges.find(
      (e) => e.target === node.id && e.mode === targetMode && e.source !== newSourceNodeId,
    )
    if (conflictEdge) storeDisconnectEdge(conflictEdge.id)
    // S2 写收口：边即真相源——不再写 firstFrameUrl/firstFrameRef/referenceImages 等快照 meta。
    // 那份快照在连边时 resultPreviewUrl 还可能为空(源未生成)=陈旧,且与其它参数写入竞态(lost-update)；
    // 所有读取方(resolver firstFrameFromEdge、显示 getEdgeSourceForSlot/resolveReferenceSlots)都已边优先，
    // 快照纯冗余。源生成后 url 由边实时解析,不需回写。
    setOpenSlotKey('')
  }
  // 把单帧槽设成一个给定 URL（上传 / 选项目素材共用）：断开该组旧画布边(切到无源节点的 url)、写 flat meta。
  const setSingleFrameUrlMeta = (slot: ImageUrlSlot, url: string) => {
    const targetMode = edgeModeForGroup(slot.group)
    const existingEdge = edges.find((e) => e.target === node.id && e.mode === targetMode)
    if (existingEdge) storeDisconnectEdge(existingEdge.id)
    const latestMeta = getLatestMeta()
    const patch: Record<string, unknown> = { [slot.key]: url, [slot.key + '_nodeRef']: null }
    if (slot.group === 'first_frame') {
      patch.firstFrameUrl = url
      patch.firstFrameRef = null
    }
    if (slot.group === 'last_frame') {
      patch.lastFrameUrl = url
      patch.lastFrameRef = null
    }
    if (slot.group === 'reference') {
      patch.referenceImages = [url]
      patch.referenceImageUrl = url
      patch.referenceImageRef = null
    }
    updateNode(node.id, { meta: { ...latestMeta, ...patch } })
    setOpenSlotKey('')
  }
  const handleSlotUpload = async (slot: ImageUrlSlot, file: File | null | undefined) => {
    if (!file) return
    if (!file.type.startsWith('image/')) {
      setUploadError(t('generationCommon.parameters.imageOnly'))
      return
    }
    setUploadingSlotKey(slot.key)
    setUploadError('')
    try {
      const uploaded = await importWorkbenchLocalAssetFile(file, file.name || slot.label, {
        ownerNodeId: node.id,
        taskKind: 'image_edit',
      })
      const url = assetUrl(uploaded)
      if (!url) throw new Error(t('generationCommon.parameters.missingImageUrl'))
      setSingleFrameUrlMeta(slot, url)
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : String(error))
    } finally {
      setUploadingSlotKey('')
    }
  }

  const comfyImageUrlSlots = buildComfyWorkflowImageUrlSlots(selectedModelOption?.meta, {
    firstFrame: t('generationCommon.parameters.firstFrame'),
    lastFrame: t('generationCommon.parameters.lastFrame'),
  })
  const modelImageUrlSlots = [
    ...(comfyImageUrlSlots ?? buildImageUrlSlots(selectedModelOption?.meta)),
    ...(comfyImageUrlSlots ? [] : imageCatalogReferenceSlot(imageCatalogConfig)),
  ].filter(
    (slot, index, slots) => slots.findIndex((item) => item.key === slot.key && item.group === slot.group) === index,
  )
  // 认得档案 → 槽位严格由当前模式声明（首帧 / 首尾帧…，切模式即换整组，互斥 hide）。
  // 认不出 → 现有启发式槽 + 视频模型 首/尾帧 兜底。
  const imageUrlSlots: ImageUrlSlot[] = archMode
    ? archetypeModeSlots(archMode)
    : shouldUseVideoFrameSlotFallback({
        isVideoLike,
        modelImageUrlSlots,
        comfyImageUrlSlots,
        vendor: selectedModelOption?.vendor,
      })
      ? [
          { key: 'firstFrameUrl', label: t('generationCommon.parameters.firstFrame'), group: 'first_frame' },
          { key: 'lastFrameUrl', label: t('generationCommon.parameters.lastFrame'), group: 'last_frame' },
        ]
      : modelImageUrlSlots
  const modeChoices = archetype ? archetypeModeChoices(archetype) : []
  const musicPanel = archetype?.family === 'elevenlabs-music'
  const showModeBar = !musicPanel && modeChoices.length > 1 && !archetype?.automaticReferenceModeId
  const showVariantBar = variantChoices.length > 1
  // 当前模式的数组参考槽（全能参考，meta-only）+ 源视频单槽（HappyHorse 视频编辑）。
  const arraySlots: ArchetypeArraySlot[] = archMode ? archetypeModeArraySlots(archMode) : []
  const sourceVideoSlot = archMode ? archetypeModeSourceVideoSlot(archMode) : null
  const showReferences = section === 'all' || section === 'references'

  // ── P1 统一参考槽：声明式 AssetSlot 列表 + 当前值 + 三类回调（单帧连边 / 数组 meta / 源视频 meta，复用上面已验证的写入逻辑）──
  const assetSlots: AssetSlot[] = [
    ...imageUrlSlots.map(
      (s): AssetSlot => ({
        key: s.key,
        // 唯一翻译点：档案路的槽标签在 archetypeModeSlots 里已翻过（对已是英文的再翻是 no-op，
        // 查不到即原样返回），**启发式路（通用中转/ComfyUI 导入）此前根本没翻** → 英文用户在这个槽
        // 上看到的是中文「参考图」。收在这里翻一次，两条路才真的一个口径。
        label: translateModelDisplayText(s.label),
        accept: 'image',
        form: 'single',
        persistAsEdge: true,
        numbered: false,
        max: 1,
      }),
    ),
    ...arraySlots.map(
      (s): AssetSlot => ({
        key: s.metaKey,
        label: s.label,
        accept: s.accept,
        form: 'array',
        persistAsEdge: false,
        numbered: s.numbered,
        max: Math.min(s.max, referencePanelSlot(panel, s.metaKey)?.slot.max ?? s.max),
        caption: s.caption,
        // 分组/编号空位/限制说明：档案声明（6home 那类「参考图片 / 自定义音频」编号槽网格）。
        ...(s.group ? { group: s.group } : {}),
        ...(s.groupLabel ? { groupLabel: s.groupLabel } : {}),
        ...(typeof s.defaultCount === 'number' ? { defaultCount: s.defaultCount } : {}),
        ...(s.constraint ? { constraint: s.constraint } : {}),
      }),
    ),
    ...(sourceVideoSlot
      ? [
          {
            key: sourceVideoSlot.metaKey,
            label: sourceVideoSlot.label,
            accept: 'video',
            form: 'single',
            persistAsEdge: false,
            numbered: false,
            max: 1,
          } as AssetSlot,
        ]
      : []),
  ]
    // 这条渠道压根发不出的槽：不显示。让用户连上一个「连了也不会进请求」的东西，才是真的坑。
    .filter((slot) => slotReachByKey[slot.key] !== 'none')
    // 只挤得进单图聚合位的槽：如实收成 1 张并说明白，别让用户放了 9 张以为都发得出去。
    .map((slot) =>
      slotReachByKey[slot.key] === 'single' && slot.max > 1
        ? { ...slot, max: 1, caption: t('generationCommon.parameters.channelSingleReferenceOnly') }
        : slot,
    )
  // 缩略图与提示词编号共用一份展示顺序，包含实际连线、上传、固定文件和逐镜站位参考。
  const resolvedFillUrlsByMetaKey = new Map<string, string[]>()
  // 槽位**已占用位置数**（含「连了边但源未生成」的 pending fill，它占位但 url 为空）。容量判断（能否再加/连）
  // 必须用它，而非「有 url 的显示图数」或「meta 数组长度」——否则被 pending 边占满的槽仍显示「+」、上传/连线
  // 写得进去却落不下（resolveReferenceSlots 没空位放）→「参考图上不去 / 连线连不上」（2026-06-25 真机存档定位）。
  const arrayOccupiedByKey = new Map<string, number>()
  for (const {slot,urls,pending} of panel?.slots ?? []) {
    const storage = referenceSlotStorage({ kind: slot.slotKind })
    if (storage) {
      resolvedFillUrlsByMetaKey.set(storage.metaKey, urls)
      arrayOccupiedByKey.set(storage.metaKey, urls.length + pending)
    }
  }
  const assetValuesByKey: Record<string, string | string[]> = {}
  for (const s of imageUrlSlots) {
    if (archMode && resolvedFillUrlsByMetaKey.has(s.key)) {
      assetValuesByKey[s.key] = resolvedFillUrlsByMetaKey.get(s.key)![0] || ''
      continue
    }
    const edgeSource = getEdgeSourceForSlot(s.group, edges, node.id)
    const nodeRef = edgeSource || getSlotNodeRef(meta, s.key)
    const thumbNode = nodeRef ? nodes.find((n) => n.id === nodeRef) : undefined
    assetValuesByKey[s.key] =
      (thumbNode ? resultPreviewUrl(thumbNode) : null) ||
      getSlotThumbUrl(meta, s.key, nodes) ||
      readMeta(meta, s.key) ||
      ''
  }
  for (const s of arraySlots)
    assetValuesByKey[s.metaKey] = resolvedFillUrlsByMetaKey.get(s.metaKey) ?? readArchetypeArray(meta, s.metaKey)
  if (sourceVideoSlot)
    assetValuesByKey[sourceVideoSlot.metaKey] =
      resolvedFillUrlsByMetaKey.get(sourceVideoSlot.metaKey)?.[0] || readMeta(meta, sourceVideoSlot.metaKey) || ''

  const handleAssetPick = (slot: AssetSlot, asset: AssetRef) => {
    const current = useGenerationCanvasStore.getState()
    const pick = resolveReferenceAsset(asset, node.id, current.nodes)
    if (pick.type === 'invalid') {
      showInfoToast(pick.reason === 'self_reference' ? t('connection.selfReference') : t('connection.resultUnavailable'))
      return
    }
    if (slot.accept !== asset.kind) { showInfoToast(t('connection.unsupported')); return }
    if (slot.form === 'array') {
      const arr = arraySlots.find((a) => a.metaKey === slot.key)
      if (!arr) return
      if (pick.type === 'edge') {
        const plan = planCanvasAssetReference({
          sourceNodeId: pick.sourceNodeId, targetNodeId: node.id,
          slotMetaKey: slot.key, slotMax: slot.max,
          nodes: current.nodes, edges: current.edges,
        })
        if (!plan.ok) {
          showInfoToast(plan.reason === 'slot_full'
            ? t('generationCommon.parameters.referenceFull', { max: slot.max })
            : plan.reason === 'source_not_referenceable' ? t('connection.sourceUnavailable') : t('connection.unsupported'))
          return
        }
        if (!plan.alreadyInSlot) {
          if (plan.existingEdgeId) updateEdgeMode(plan.existingEdgeId, plan.mode)
          else storeConnectNodes(pick.sourceNodeId, node.id, plan.mode)
        }
      } else handleArrayAdd({ ...arr, max: slot.max }, pick.url)
      setOpenSlotKey('')
      return
    }
    if (slot.persistAsEdge) {
      const img = imageUrlSlots.find((i) => i.key === slot.key)
      if (!img) return
      if (pick.type === 'edge') handleSlotAssignment(img, pick.sourceNodeId)
      else setSingleFrameUrlMeta(img, pick.url)
      return
    }
    updateMeta({ [slot.key]: pick.type === 'file' ? pick.url : asset.renderUrl })
    setOpenSlotKey('')
  }
  const handleAssetUpload = async (slot: AssetSlot, file: File) => {
    if (slot.form === 'array') {
      const arr = arraySlots.find((a) => a.metaKey === slot.key)
      if (arr) await handleArrayUpload(arr, file)
      return
    }
    if (slot.persistAsEdge) {
      const img = imageUrlSlots.find((i) => i.key === slot.key)
      if (img) await handleSlotUpload(img, file)
      return
    }
    await handleSourceVideoUpload(slot.key, file)
  }
  // 同槽内拖拽重排:移动 referenceXxxUrls 数组项(单源 setArrayValue 写入);character{N} 编号由
  // projectPromptForSend 按新数组位置自动重算(单源,无需手动改 prompt/chip)。
  const handleReorder = (slot: AssetSlot, from: number, to: number) => {
    if (slot.form !== 'array') return
    const shown = assetValuesByKey[slot.key]
    if (!Array.isArray(shown)) return
    if (musicPanel && slot.accept === 'video') {
      const row = referencePanelSlot(panel, slot.key)
      if (row) updateMeta({ musicVideoOrder: moveMusicVideo(row.slot.fills, from, to) })
      return
    }
    const arr = readArchetypeArray(getLatestMeta(), slot.key)
    const a = arr.indexOf(shown[from]), b = arr.indexOf(shown[to])
    if (a < 0 || b < 0 || a === b) return
    setArrayValue(slot.key, moveArrayItem(arr, a, b))
  }
  const handleAssetRemove = (slot: AssetSlot, index: number) => {
    const shown = assetValuesByKey[slot.key]
    const url = Array.isArray(shown) ? shown[index] : shown
    // 首尾帧和源视频也可能来自跨画布直引。按点击时的文件核对最新槽位，连同提示词引用一次撤销。
    if (slot.form === 'array' || referencePanelSlot(panel, slot.key)?.urls.includes(url)) {
      if (!url) return
      const current = useGenerationCanvasStore.getState()
      const target = current.nodes.find(item => item.id === node.id)
      if (!target) return
      const { edgeIds, patch } = removePanelReference(target, current.nodes, current.edges, slot.key, url)
      if (!edgeIds.length && !Object.keys(patch).length) return
      current.captureHistory()
      const gesture = getActiveCanvasGestureContext() ?? { source: 'user' as const, txnId: crypto.randomUUID() }
      withCanvasGestureContext({ ...gesture, suppressUndoBarriers: true }, () => {
        for (const id of edgeIds) storeDisconnectEdge(id)
        if (Object.keys(patch).length) updateNode(target.id, patch)
      })
      setOpenSlotKey('')
      return
    }
    if (slot.persistAsEdge) {
      const img = imageUrlSlots.find((i) => i.key === slot.key)
      if (img) handleSlotAssignment(img, '')
      return
    }
    updateMeta({ [slot.key]: null })
  }

  // section="parameters"：底栏 = 模型芯片 + 变体 + 最常调参数内联 + 「更多」弹层（主次分层，实现见 InlineParameterBar）。
  if (section === 'parameters') {
    return (
      <InlineParameterBar
        portalTarget={parameterPortalTarget}
        inline={inline}
        mediaNode={isImageLike || isVideoLike}
        alwaysShowAdvanced={inline && isImageLike}
        quantity={quantity} onQuantityChange={onQuantityChange} quantityDisabled={quantityDisabled}
        modelOptions={modelOptions}
        modelCatalogStatus={modelCatalogStatus}
        renderedControls={musicPanel ? [] : archetype?.family === 'elevenlabs-stems' ? renderedControls.filter(c => c.key !== 'output_format')
          : archetype?.family.startsWith('elevenlabs-') ? renderedControls.filter(c => c.key !== 'voice_id') : renderedControls}
        selectedModelOption={selectedModelOption}
        archetype={archetype}
        meta={displayMeta}
        lastSubmittedSeed={node.result?.provenance?.provider === selectedModelOption?.vendor
          && node.result?.provenance?.modelKey === selectedModelOption?.modelKey ? node.result?.provenance?.seed : undefined}
        onModelChange={handleModelChange}
        onCatalogControlChange={handleControlChange}
        onParameterControlChange={handleControlChange}
        variantChoices={showVariantBar ? variantChoices : []}
        activeVariantId={activeVariantId}
        onVariantSelect={handleVariantSwitch}
        automaticMode={inline && (isImageLike || Boolean(archetype?.automaticReferenceModeId))}
        modeChoices={musicPanel ? [] : modeChoices}
        activeModeId={activeMode?.id || ''}
        onModeSelect={handleModeSwitch}
      />
    )
  }

  // 模式分段切换要常驻（即便当前模式无参考槽，如纯文生）——有 modeBar / 数组槽 / 源视频槽都不空返回。
  // 变体（型号）已从这里挪到底栏 InlineParameterBar 的小下拉（用户拍板：和模型并排在最下面），不再占顶部一排。
  // 处理类 ComfyUI 工作流（去背景/超分/补帧）图里没有提示词槽——诚实说一句，
  // 否则用户在下面的提示词框里打了字却毫无作用，只会以为是我们坏了（D4 缺口明着标）。
  const comfyTakesPrompt = comfyWorkflowTakesPrompt(selectedModelOption?.meta)
  const showNoPromptNote = section === 'references' && comfyTakesPrompt === false
  // 未选模型时首尾帧也有独立槽位，通用参考栏只补充尚未展示的素材。
  const storedReferences = !selectedModelOption && !archMode
    ? inlineReferencePresentation(node, nodes, edges).filter(reference =>
        !assetSlots.some(slot => assetValuesByKey[slot.key] === (reference.mentionUrl || reference.url)))
    : []

  if (
    section === 'references' && !inline &&
    imageUrlSlots.length === 0 &&
    arraySlots.length === 0 &&
    !sourceVideoSlot &&
    !showModeBar &&
    !showNoPromptNote &&
    storedReferences.length === 0 &&
    browseAllRequest === 0
  )
    return null

  // 走到这里只剩 section="references"（parameters/settings 已提前 return；旧的 all/model/controls 网格
  // 渲染随设置弹层落地而删除——参数现在进设置弹层，模型进底栏芯片，不再有这套裸值网格，Rule 1/12）。
  const rootClassName = cn('generation-canvas-v2-node__ref-section', 'flex flex-col gap-1')

  return (
    <div className={rootClassName} aria-label={t('generationCommon.parameters.referencesAria')}>
      {showReferences && showModeBar && !inline ? (
        <ModeBar choices={modeChoices} activeId={activeMode?.id || ''} onSelect={handleModeSwitch} />
      ) : null}
      {showReferences && storedReferences.length > 0 ? <div className="node-inline-composer__reference-strip">
        {storedReferences.map((reference, index) => <button type="button" key={`${reference.url}-${index}`}
          className="node-inline-composer__thumbnail" aria-label={`${reference.label} ${index + 1}`}
          onClick={() => {
            if (readOnly) { onReferenceActivate?.(); return }
            if (reference.url) onInsertMention?.(reference.mentionUrl || reference.url)
          }}>
          {reference.url && reference.kind !== 'audio' ? <AssetThumbnail url={reference.url} kind={reference.kind} /> : <span>{index + 1}</span>}
        </button>)}
      </div> : null}

      {showReferences && panel?.slots.some(({ slot }) => slot.slotKind === 'image_ref' && slot.fills.some(fill => fill.status === 'pending-extraction')) &&
        <span className="text-caption text-oxlyc-ink-60">{t('generationCommon.agentPlan.relay')}</span>}
      {showReferences && !(inline && isImageLike && archMode?.intent === 'text') && (inline || assetSlots.length > 0 || browseAllRequest > 0) ? (
        <AssetReference
          videoReferences={isVideoLike || isImageLike}
          compact={inline}
          slots={assetSlots}
          valuesByKey={assetValuesByKey}
          audioNameForUrl={musicPanel ? url => {
            const source = panel?.slots.find(row => row.slot.slotKind === 'audio_ref')?.slot.fills.find(fill => fill.url === url)?.origin
            return source?.type === 'edge' ? nodes.find(item => item.id === source.sourceNodeId)?.title?.trim() : undefined
          } : undefined}
          occupiedByKey={arrayOccupiedByKey}
          projectId={getDesktopActiveProjectId() || null}
          openSlotKey={openSlotKey}
          uploadingSlotKey={uploadingSlotKey || uploadingArrayKey}
          onTogglePicker={(key) => setOpenSlotKey((prev) => (prev === key ? '' : key))}
          onPick={handleAssetPick}
          onUpload={(slot, file) => {
            void handleAssetUpload(slot, file)
          }}
          onRemove={handleAssetRemove}
          onInsertMention={readOnly ? undefined : onInsertMention}
          onReorder={readOnly ? undefined : handleReorder}
          browseAllRequest={readOnly ? 0 : browseAllRequest}
          readOnly={readOnly}
          onReferenceActivate={onReferenceActivate}
        />
      ) : null}

      {showNoPromptNote ? (
        <div className={cn('text-ink-40 text-micro leading-tight')}>
          {t('generationCommon.parameters.comfyNoPrompt')}
        </div>
      ) : null}

      {showReferences && uploadError ? (
        <div className={cn('text-workbench-danger text-micro leading-tight')} role="alert">
          {uploadError}
        </div>
      ) : null}
    </div>
  )
}
