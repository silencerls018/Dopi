import { uiText } from '../../../../electron/i18n/uiText'
import React from 'react'
import { useTranslation } from 'react-i18next'
import type { Editor } from '@tiptap/react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { IconFileText, IconMaximize } from '../../../vendor/tablerIcons'
import { AssetThumbnail } from '../../../media/AssetThumbnail'
import { OxlycLoadingMark } from '../../../design'
import { NodeGenerateButton } from './NodeGenerateButton'
import { useGenerationCost } from './useGenerationCost'
import { cn } from '../../../utils/cn'
import { fetchUserPrompts, type PromptMediaType, type PromptReferenceImage } from '../../api/promptLibraryApi'
import PromptEditor from '../../assets/PromptEditor'
import { promptToContent } from '../../assets/promptEditorContent'
import { useCurrentVideoReferenceAssets } from '../../assets/useDramaVideoReferences'
import { useNodeMentionSource } from './useNodeMentionSource'
import { asMentionLibraryAsset } from './mentionCandidates'
import { NodeMentionScope } from './NodeMentionScope'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useGenerationModelOptions, findModelOptionByIdentifier } from '../adapters/modelOptionsAdapter'
import { nodeSelectedModelAddress } from './controls/parameterControlModel'
import { canRunGenerationNode, confirmAndRunNode, confirmAndRunNodeVariants, regenerateNodeInPlace } from '../runner/generationRunController'
import { collectUngeneratedReferenceAncestors } from '../runner/referenceAncestors'
import { buildDependencyWaves } from '../runner/dependencyWaves'
import { useBatchPlanPreviewStore } from '../components/batchPlanPreview'
import NodeParameterControls from './NodeParameterControls'
import { ShotBlockingUsageList } from './ShotBlockingUsageList'
import { isBlockingDiagram } from '../../../../electron/shared/blockingLineArt'
import type { InlineComposerIntent } from './NodeInlineComposer'
import { useNodeAssetDrop } from './useNodeAssetDrop'
import { persistActiveWorkbenchProjectNow } from '../../project/workbenchProjectSession'
import {
  getGenerationNodeExecutionKind,
  getGenerationNodePromptPlaceholder,
  isAudioLikeGenerationNodeKind,
  isImageLikeGenerationNodeKind,
  isVideoLikeGenerationNodeKind,
} from '../model/generationNodeKinds'
import { resolveTaskArchetype } from '../runner/catalogTaskResolve'
import { applyArchetypeModeSwitch, currentArchetypeMode } from './controls/archetypeMeta'
import { archetypeForNode, resolveModeForReferenceDemand } from '../agent/referenceEdgeCapability'
import { addAssetUrlToNode } from './nodeAssetWrite'
import { toast } from '../../../ui/toast'
import { getTextGenMode, type TextGenMode } from '../runner/textActions'
import {
  parseGenerationVariantCount,
  effectiveGenerationVariantCount,
  type GenerationVariantCount,
} from './generationVariantCount'
import { useComposerViewportPlacement } from './useComposerViewportPlacement'
import { ExpandedNodePromptEditor } from './ExpandedNodePromptEditor'
import { NodePromptReferenceRail, ReferenceDockToggle } from './NodePromptReferenceRail'
import { inlineReferenceDock } from './inlineComposerLayout'
import { MagicReferenceButton } from './MagicReferenceButton'
import { requestSelectionPromptSave } from '../components/selectionPromptSaveRequest'
import { ElevenLabsAudioPanel } from './ElevenLabsAudioPanel'
import { ElevenMusicPanel, ElevenMusicOptions } from './ElevenMusicPanel'
import { musicIssue } from '../runner/elevenMusicRequest'
import { elevenLabsPurpose } from '../../../../electron/catalog/elevenLabsSchema'
import { needsElevenLabsClone } from '../model/elevenLabsVoiceSamples'
import type { VoiceCloneHandle } from '../../music/VoiceCloneForm'

// C5 P2：文本节点的三种生成模式（label 由 composer.append/rewrite/replace 在渲染处翻译）。
const TEXT_GEN_MODES: { value: TextGenMode; labelKey: string }[] = [
  { value: 'append', labelKey: 'composer.append' },
  { value: 'rewrite', labelKey: 'composer.rewrite' },
  { value: 'replace', labelKey: 'composer.replace' },
]
const TEXT_MODE_PLACEHOLDER_KEY: Record<TextGenMode, string> = {
  append: 'composer.appendPlaceholder',
  rewrite: 'composer.rewritePlaceholder',
  replace: 'composer.replacePlaceholder',
}

const PROMPT_PICKER_WIDTH = 245
const PROMPT_PICKER_MIN_WIDTH = 240
const PROMPT_PICKER_MAX_HEIGHT = 310
const PROMPT_PICKER_MARGIN = 12
const PROMPT_PICKER_PREVIEW_WIDTH = 296
const PROMPT_PICKER_PREVIEW_GAP = 4
const PROMPT_PICKER_PREVIEW_MAX_HEIGHT = 380

type PromptPickerPosition = {
  left: number
  top: number
  width: number
}

// 生成节点的浮动 composer：references + 提示词 + 参数 + 生成/重新生成按钮。
// 从 BaseGenerationNode 抽出（A1.5 接缝）：只有「生成类」节点挂它，素材节点不挂。
// 所有生成相关依赖（runner / NodeParameterControls / 布局计算）都收在这里，壳保持 kind 无关。

type Props = {
  node: GenerationCanvasNode
  visualSize: { width: number; height: number }
  inline?: boolean
  intent?: InlineComposerIntent | null
  onIntentHandled?: () => void
  inlineQuantity?: GenerationVariantCount
  onInlineQuantityChange?: (count: GenerationVariantCount) => void
}

// 提示词只此一家（素材面收敛 2026-07-22）：picker 读主提示词库「我的库」（原素材盒 localStorage 私账已并入）。
type PromptPickerItem = {
  id: string
  title: string
  prompt: string
  promptType: PromptMediaType
  referenceImages: PromptReferenceImage[]
}

type BrowserPromptPickerPopoverProps = {
  items: PromptPickerItem[]
  position: PromptPickerPosition | null
  onSelect: (item: PromptPickerItem) => void
  setNodeRef: (node: HTMLDivElement | null) => void
}

function BrowserPromptPickerPopover({
  items,
  position,
  onSelect,
  setNodeRef,
}: BrowserPromptPickerPopoverProps): React.ReactPortal | null {
  const { t } = useTranslation()
  const [hoveredPromptId, setHoveredPromptId] = React.useState<string | null>(null)
  const [previewTop, setPreviewTop] = React.useState(0)
  const [previewAnchorCenter, setPreviewAnchorCenter] = React.useState(0)
  const previewCardRef = React.useRef<HTMLElement | null>(null)
  const hoveredItem = hoveredPromptId ? items.find((item) => item.id === hoveredPromptId) ?? null : null
  const hoveredReferences = hoveredItem?.referenceImages ?? []
  const showHoveredPrompt = React.useCallback((id: string, row: HTMLElement): void => {
    setHoveredPromptId(id)
    const root = row.closest('[data-prompt-picker-root="true"]')
    const rootRect = root?.getBoundingClientRect()
    const rowRect = row.getBoundingClientRect()
    const anchorCenter = rootRect ? rowRect.top - rootRect.top + rowRect.height / 2 : rowRect.height / 2
    const nextItem = items.find((item) => item.id === id)
    const referenceCount = nextItem?.referenceImages.length ? 1 : 0
    const innerWidth = PROMPT_PICKER_PREVIEW_WIDTH - 16
    const promptPreviewHeight = nextItem?.prompt ? 118 : 0
    const estimatedHeight = Math.min(
      PROMPT_PICKER_PREVIEW_MAX_HEIGHT,
      16 + referenceCount * (innerWidth * 9 / 16) + promptPreviewHeight,
    )
    setPreviewAnchorCenter(anchorCenter)
    setPreviewTop(anchorCenter - estimatedHeight / 2)
  }, [items])
  React.useLayoutEffect(() => {
    if (hoveredReferences.length === 0) return
    const card = previewCardRef.current
    if (!card) return
    setPreviewTop(previewAnchorCenter - card.getBoundingClientRect().height / 2)
  }, [hoveredReferences.length, previewAnchorCenter])
  if (!position || typeof document === 'undefined') return null

  return createPortal(
    <motion.div
      ref={setNodeRef}
      data-prompt-picker-root="true"
      className="fixed z-[80] overflow-visible"
      style={{ left: position.left, top: position.top, width: position.width, transformOrigin: 'top right' }}
      initial={{ opacity: 0, y: -6, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -4, scale: 0.98 }}
      transition={{ type: 'spring', stiffness: 420, damping: 34, mass: 0.7 }}
      role="menu"
      aria-label={t('generationCommon.composer.promptLibrary')}
      onPointerDown={(event) => event.stopPropagation()}
      onMouseLeave={() => setHoveredPromptId(null)}
    >
      <div className="max-h-[310px] overflow-hidden rounded-oxlyc bg-oxlyc-paper shadow-oxlyc-lg">
        <div className="min-w-0 overflow-y-auto py-1">
          {items.length === 0 ? (
            <div className="grid min-h-24 place-items-center px-4 text-center text-caption text-oxlyc-ink-40">
              {t('generationCommon.composer.emptyPromptLibrary')}
            </div>
          ) : (
            items.map((item) => (
              <button
                key={item.id}
                type="button"
                role="menuitem"
                className={cn(
                  'grid w-full min-w-0 grid-cols-[32px_minmax(0,1fr)] items-center gap-2 border-0 bg-transparent px-2.5 py-1.5 text-left',
                  'cursor-pointer transition-colors duration-[var(--oxlyc-transition-fast)]',
                  'text-oxlyc-ink-70 hover:bg-oxlyc-ink-05 hover:text-oxlyc-ink',
                )}
                onMouseEnter={(event) => showHoveredPrompt(item.id, event.currentTarget)}
                onFocus={(event) => showHoveredPrompt(item.id, event.currentTarget)}
                onClick={() => onSelect(item)}
              >
                {item.referenceImages[0]?.url ? (
                  <AssetThumbnail
                    url={item.referenceImages[0].url}
                    className="block size-8 rounded-oxlyc-sm object-cover"
                  />
                ) : (
                  <span className="grid size-8 place-items-center rounded-oxlyc-sm bg-oxlyc-bg text-oxlyc-ink-35">
                    <IconFileText size={15} stroke={1.6} aria-hidden="true" />
                  </span>
                )}
                <span className="block min-w-0 overflow-hidden whitespace-nowrap text-caption leading-none">
                  {item.prompt}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
      {hoveredReferences.length > 0 ? (
        <aside
          ref={previewCardRef}
          className="absolute left-full overflow-hidden rounded-oxlyc bg-oxlyc-paper p-2 shadow-oxlyc-lg"
          style={{
            top: previewTop,
            marginLeft: PROMPT_PICKER_PREVIEW_GAP,
            width: PROMPT_PICKER_PREVIEW_WIDTH,
            maxHeight: PROMPT_PICKER_PREVIEW_MAX_HEIGHT,
          }}
        >
          <div className="grid gap-2">
            {hoveredReferences.slice(0, 1).map((reference, index) => (
              <div
                key={`${reference.url}-${index}`}
                className="overflow-hidden rounded-oxlyc-sm bg-oxlyc-paper shadow-oxlyc-sm"
              >
                <AssetThumbnail url={reference.url} profile="canvas" className="block aspect-video w-full object-cover" />
              </div>
            ))}
            {hoveredItem?.prompt ? (
              <div className="overflow-hidden rounded-oxlyc-sm bg-oxlyc-bg/70 px-2 py-1.5 text-caption leading-snug text-oxlyc-ink-70 [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:6] [overflow-wrap:anywhere]">
                {hoveredItem.prompt}
              </div>
            ) : null}
          </div>
        </aside>
      ) : null}
    </motion.div>,
    document.body,
  )
}

export default function NodeGenerationComposer({ node, visualSize, inline = false, intent, onIntentHandled, inlineQuantity, onInlineQuantityChange }: Props): JSX.Element {
  const { t } = useTranslation()
  const updateNode = useGenerationCanvasStore((state) => state.updateNode)
  const status = node.status || 'idle'
  const cloneRef = React.useRef<VoiceCloneHandle>(null)
  const [cloneReady, setCloneReady] = React.useState(false)
  const [cloneActive, setCloneActive] = React.useState(false)
  const [preparingVoice, setPreparingVoice] = React.useState(false)
  const generateInFlight = React.useRef(false)
  const isGenerating = status === 'queued' || status === 'running'
  const hasResult = Boolean(node.result?.url)
  const nodeExecutionKind = getGenerationNodeExecutionKind(node.kind)
  // v0.7.2 perf: 用 boolean primitive 订阅 canGenerate
  const canGenerate = useGenerationCanvasStore((state) =>
    canRunGenerationNode(node, { nodes: state.nodes, edges: state.edges }),
  ) && !isGenerating
  // 自动备齐参考（对话 2026-06-14）：本节点经参考边、尚未出图的上游 id（稳定 key 订阅防抖）。
  // 有则「生成」不裸跑，转而排依赖波次（参考先生成→本节点后生成）走批量确认条。
  const pendingRefKey = useGenerationCanvasStore((state) =>
    collectUngeneratedReferenceAncestors(node.id, { nodes: state.nodes, edges: state.edges }).join(','),
  )
  const hasPendingRefs = pendingRefKey.length > 0
  // 视频缺参考本会禁用「生成」；但若缺的是「连了线、只是还没生成」的上游 → 仍可点（去备齐），不禁用。
  const isTextKind = node.kind === 'text'
  // 声音节点：解析当前档案模式（配音 speech / 转写 transcribe），驱动「台词框 vs 音频参考槽」分流。
  const isAudioKind = isAudioLikeGenerationNodeKind(node.kind)
  const elevenPurpose = isAudioKind ? elevenLabsPurpose(node.meta) : null
  const cloneRequired = useGenerationCanvasStore(state => needsElevenLabsClone(node, state.nodes, state.edges))
  const audioMode = React.useMemo(() => {
    if (!isAudioKind) return null
    const meta = node.meta || {}
    const archetype = resolveTaskArchetype(meta)
    return archetype ? currentArchetypeMode(archetype, meta) : null
  }, [isAudioKind, node.meta])
  const music = elevenPurpose === 'music'
  const musicMode = audioMode?.id || 'music'
  const [musicHold, setMusicHold] = React.useState('')
  const issue = music || elevenPurpose === 'stems' ? musicIssue(node.meta || {}, musicMode) : ''
  const canGenerateNow = !issue && !musicHold && !preparingVoice && (cloneActive ? cloneReady : canGenerate || (hasPendingRefs && !isGenerating))
  const audioIsTranscribe = audioMode?.transportTaskKind === 'transcribe' || (isAudioKind && audioMode?.promptRequired === false && musicMode !== 'video_music')
  const textGenMode = getTextGenMode(node)
  const hasPromptPickerButton = Boolean(nodeExecutionKind) && !isAudioKind && !audioIsTranscribe && !isTextKind && nodeExecutionKind !== 'image' && nodeExecutionKind !== 'video'
  const showsPromptEditor = !audioIsTranscribe && !isTextKind
  const hasReferenceControls =
    isImageLikeGenerationNodeKind(node.kind) || isVideoLikeGenerationNodeKind(node.kind) || isAudioKind
  // 持有 prompt 编辑器实例,供「点参考 tile → 在光标处插入 chip」(@ 内联引用主路径)。
  const [promptEditor, setPromptEditor] = React.useState<Editor | null>(null)
  const [promptPickerOpen, setPromptPickerOpen] = React.useState(false)
  const [promptPickerItems, setPromptPickerItems] = React.useState<PromptPickerItem[]>([])
  // 变体张数是会话态、不落盘；显式列出 1–4，避免循环按钮让用户猜下一档。
  const quantityModels = useGenerationModelOptions(node.kind)
  const quantityAddress = nodeSelectedModelAddress(node.meta || {})
  const quantityModel = findModelOptionByIdentifier(quantityModels, quantityAddress.modelKey, quantityAddress.vendorKey)
  const variantCount = effectiveGenerationVariantCount(inlineQuantity ?? parseGenerationVariantCount(String(node.meta?.generationVariantCount || 1)), quantityModel?.meta)
  const cost = useGenerationCost(node, quantityAddress.vendorKey, variantCount, canGenerateNow && !hasPendingRefs && (!isTextKind || quantityAddress.vendorKey === 'updream'))
  const setVariantCount = onInlineQuantityChange ?? ((quantity: GenerationVariantCount) => {
    const store = useGenerationCanvasStore.getState()
    const latest = store.nodes.find((candidate) => candidate.id === node.id)
    if (latest) store.updateNode(node.id, { meta: { ...latest.meta, generationVariantCount: quantity } })
  })
  const referenceDock = inlineReferenceDock(node)
  const [browseAssetsRequest, setBrowseAssetsRequest] = React.useState(0)
  const browseAssets = React.useCallback(() => setBrowseAssetsRequest((current) => current + 1), [])
  const [promptPickerPosition, setPromptPickerPosition] = React.useState<PromptPickerPosition | null>(null)
  const promptPickerButtonRef = React.useRef<HTMLButtonElement | null>(null)
  const promptPickerPopoverRef = React.useRef<HTMLDivElement | null>(null)
  // 拖文件到卡 → 加为参考（捷径 A）。仅当当前模式有数组参考槽时接管拖拽。
  const { acceptsDrop, isDragOver, isUploading, dropHandlers } = useNodeAssetDrop(node)
  const videoReferences = isVideoLikeGenerationNodeKind(node.kind)
  const { assets: projectAssets, linkAssets, sceneLooks, loading: projectAssetsLoading } = useCurrentVideoReferenceAssets(videoReferences || isImageLikeGenerationNodeKind(node.kind))
  const mentionLibraryAssets = React.useMemo(
    () => projectAssets
      .filter((asset) => (asset.kind === 'image' || asset.kind === 'video' || asset.kind === 'audio') && asset.renderUrl)
      .map(asMentionLibraryAsset),
    [projectAssets],
  )
  const { orderedMentionReferences: mentionCandidates, mentionSearch, onMentionSelect } =
    useNodeMentionSource(node, mentionLibraryAssets, videoReferences ? sceneLooks : undefined)
  const insertMention = React.useCallback((url: string) => {
    if (!promptEditor || promptEditor.isDestroyed) return
    const reference = mentionCandidates.find((candidate) => candidate.url === url)
    // 编号与措辞都取自真相源（mentionCandidates）——点面板①插出来的 chip 必须就是「图1」。
    promptEditor.commands.insertAssetMention(url, reference?.index, reference?.kind, reference?.label)
  }, [mentionCandidates, promptEditor])

  const loadPromptPickerItems = React.useCallback((): void => {
    void fetchUserPrompts()
      .then((prompts) => {
        setPromptPickerItems(prompts.map((prompt) => ({
          id: prompt.id,
          title: prompt.title,
          prompt: prompt.prompt,
          promptType: prompt.promptType,
          referenceImages: prompt.referenceImages ?? [],
        })))
      })
      .catch(() => setPromptPickerItems([]))
  }, [])

  const updatePromptPickerPosition = React.useCallback((): void => {
    const button = promptPickerButtonRef.current
    if (!button || typeof window === 'undefined') return
    const rect = button.getBoundingClientRect()
    const viewportWidth = window.innerWidth
    const viewportHeight = window.innerHeight
    const availableWidth = viewportWidth - PROMPT_PICKER_MARGIN * 2
    const width = Math.max(
      PROMPT_PICKER_MIN_WIDTH,
      Math.min(PROMPT_PICKER_WIDTH, availableWidth),
    )
    const maxLeft = viewportWidth - width - PROMPT_PICKER_MARGIN
    const left = Math.max(
      PROMPT_PICKER_MARGIN,
      Math.min(rect.right - width, maxLeft),
    )
    const belowTop = rect.bottom + 8
    const aboveTop = rect.top - PROMPT_PICKER_MAX_HEIGHT - 8
    const top = belowTop + PROMPT_PICKER_MAX_HEIGHT <= viewportHeight - PROMPT_PICKER_MARGIN
      ? belowTop
      : Math.max(PROMPT_PICKER_MARGIN, Math.min(aboveTop, viewportHeight - PROMPT_PICKER_MAX_HEIGHT - PROMPT_PICKER_MARGIN))
    setPromptPickerPosition({ left, top, width })
  }, [])

  React.useEffect(() => {
    if (!promptPickerOpen) return undefined
    const handlePointerDown = (event: PointerEvent): void => {
      const target = event.target as Node | null
      if (target && promptPickerButtonRef.current?.contains(target)) return
      if (target && promptPickerPopoverRef.current?.contains(target)) return
      setPromptPickerOpen(false)
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setPromptPickerOpen(false)
    }
    window.addEventListener('pointerdown', handlePointerDown, { capture: true })
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, { capture: true })
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [promptPickerOpen])

  React.useLayoutEffect(() => {
    if (!promptPickerOpen || typeof window === 'undefined') return undefined
    updatePromptPickerPosition()
    const frame = window.requestAnimationFrame(updatePromptPickerPosition)
    const handleViewportChange = (): void => updatePromptPickerPosition()
    window.addEventListener('resize', handleViewportChange)
    window.addEventListener('scroll', handleViewportChange, true)
    return () => {
      window.cancelAnimationFrame(frame)
      window.removeEventListener('resize', handleViewportChange)
      window.removeEventListener('scroll', handleViewportChange, true)
    }
  }, [promptPickerOpen, updatePromptPickerPosition])

  const togglePromptPicker = React.useCallback((event: React.MouseEvent<HTMLButtonElement>): void => {
    event.stopPropagation()
    if (promptPickerOpen) {
      setPromptPickerOpen(false)
      return
    }
    loadPromptPickerItems()
    updatePromptPickerPosition()
    setPromptPickerOpen(true)
  }, [loadPromptPickerItems, promptPickerOpen, updatePromptPickerPosition])

  const applyPromptPickerItem = React.useCallback(
    (item: PromptPickerItem): void => {
      if (promptEditor && !promptEditor.isDestroyed) {
        promptEditor.commands.setContent(promptToContent(item.prompt, mentionCandidates))
        promptEditor.commands.focus('end')
      }
      updateNode(node.id, { prompt: item.prompt })
      const referenceUrls = item.referenceImages.map((reference) => reference.url).filter(Boolean)
      if (referenceUrls.length) {
        const state = useGenerationCanvasStore.getState()
        const target = state.nodes.find((candidate) => candidate.id === node.id)
        const archetype = target ? archetypeForNode(target) : null
        if (target && archetype) {
          const promotedModeId = resolveModeForReferenceDemand(
            archetype,
            (target.meta || {}) as Record<string, unknown>,
            [{ slots: ['image_ref'], asset: 'image' }],
          )
          if (promotedModeId) {
            state.updateNode(node.id, {
              meta: applyArchetypeModeSwitch((target.meta || {}) as Record<string, unknown>, archetype, promotedModeId),
            })
          }
        }
        const outcomes = referenceUrls.map((url) => addAssetUrlToNode(node.id, 'image', url))
        if (outcomes.every((outcome) => outcome.status === 'no-slot')) {
          toast(t('generationCommon.composer.promptReferenceUnsupported'), 'info')
        }
      }
      setPromptPickerOpen(false)
      void persistActiveWorkbenchProjectNow().catch(() => {})
    },
    [mentionCandidates, node.id, promptEditor, t, updateNode],
  )

  const handleGenerate = async (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    if (generateInFlight.current || isGenerating) return
    generateInFlight.current = true
    try {
      if (cloneRef.current) {
        if (!node.prompt?.trim()) { toast(uiText('enterSpeechDialogueFirst'), 'info'); return }
        setPreparingVoice(true)
        if (!await cloneRef.current.prepare()) return
      }
      const state = useGenerationCanvasStore.getState()
      const latest = state.nodes.find(item => item.id === node.id)
      if (!latest || latest.meta?.modelKey !== node.meta?.modelKey) return
      // 自动备齐参考：本节点有「连了线但还没出图」的上游 → 不裸跑，排依赖波次（参考先、本镜后）
      // 走批量确认条（确认前零调用零扣费；用户一眼看到先生成谁、再生成谁）。根治单节点生成绕过
      // 依赖、参考没回灌进镜头的整类问题（对话 2026-06-14）。
      const pendingRefs = collectUngeneratedReferenceAncestors(node.id, { nodes: state.nodes, edges: state.edges })
      if (pendingRefs.length > 0) {
        const plan = buildDependencyWaves([...pendingRefs, node.id], { nodes: state.nodes, edges: state.edges })
        useBatchPlanPreviewStore.getState().open(plan)
        return
      }
      if (!canRunGenerationNode(latest, { nodes: state.nodes, edges: state.edges })) return
      const priceTicket = cost.beforeGenerate()
      if (priceTicket === null) return
      // ×N 变体连发（样张拍板 2026-07-29）：一次确认按 N 张报成本，串行连跑，出图堆进本节点历史。
      if (variantCount > 1) {
        await confirmAndRunNodeVariants(node.id, variantCount, { priceTicket })
        return
      }
      // 已有结果的「重新生成」原地回填：新图进当前节点堆叠并设为主图，不再复制新节点。
      if (hasResult) await regenerateNodeInPlace(node.id, priceTicket)
      else await confirmAndRunNode(node.id, { priceTicket })
    } finally { generateInFlight.current = false; setPreparingVoice(false) }
  }

  const { anchorRef, canvasZoom, shiftX } = useComposerViewportPlacement({
    node,
    visualSize,
    inline,
  })
  const [expandedPromptHost, setExpandedPromptHost] = React.useState<HTMLElement | null>(null)
  const closeExpandedPrompt = React.useCallback((): void => setExpandedPromptHost(null), [])
  const openExpandedPrompt = React.useCallback((event?: React.MouseEvent<HTMLElement>): void => {
    event?.stopPropagation()
    const host = anchorRef.current?.closest<HTMLElement>('.generation-canvas-v2__stage') ?? null
    if (!host) return
    setPromptPickerOpen(false)
    setExpandedPromptHost(host)
  }, [anchorRef])
  const promptPlaceholder = isTextKind
    ? t(`generationCommon.${TEXT_MODE_PLACEHOLDER_KEY[textGenMode]}`)
    : musicMode === 'video_music' && music ? uiText('musicPromptOptional')
    : music && musicMode !== 'music' ? uiText('musicStylePrompt')
    : music ? uiText('musicTextPrompt')
    : elevenPurpose === 'speech' ? '输入要朗读的台词；V4 可用 [whispering] 等标签指导表达…'
    : getGenerationNodePromptPlaceholder(node.kind)

  React.useEffect(() => {
    if (!intent || !promptEditor || promptEditor.isDestroyed) return
    onIntentHandled?.()
    if (intent === 'expand') { openExpandedPrompt(); return }
    if (intent === 'prompt') { promptEditor.commands.focus('end'); return }
    if (intent === 'context') {
      const box = (promptEditor.view.dom.closest('.node-inline-composer__prompt') || promptEditor.view.dom).getBoundingClientRect()
      promptEditor.view.dom.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: box.left + 12, clientY: box.top + 12 }))
      return
    }
    const selectors: Record<string, string> = {
      ratio: '[data-inline-group="ratio"]', resolution: '[data-inline-group="resolution"]', duration: '[data-inline-group="duration"]',
      references: '.node-inline-composer__references [data-add-asset]',
      model: '.node-inline-composer__model', mode: '.node-inline-composer__mode', parameters: '[data-inline-summary]', advanced: '[data-inline-advanced]',
      quantity: '[data-inline-quantity] button', generate: '[data-inline-generate]', smart: '[data-smart-reference-trigger]',
    }
    const button = anchorRef.current?.querySelector<HTMLButtonElement>(selectors[intent])
    if (intent === 'references' && !button) browseAssets()
    else if (!button && ['ratio', 'resolution', 'duration'].includes(intent)) anchorRef.current?.querySelector<HTMLButtonElement>('.node-inline-composer__model')?.click()
    else button?.click()
  }, [intent, promptEditor, onIntentHandled, openExpandedPrompt, anchorRef, browseAssets])

  return (
    <NodeMentionScope node={node} references={mentionCandidates} search={mentionSearch} loading={projectAssetsLoading}>
      {/* 外层只做定位锚（不裁剪），宽度跟随内层卡（w-max 包住按内容长开的卡，便于 -translate-x-1/2 居中）。 */}
      <div
      ref={anchorRef}
      className={cn(
        'generation-canvas-v2-node__composer',
        inline ? 'relative w-full' : 'absolute left-1/2 z-[8] w-max',
        // 画布拖动期间隐身（拖节点、拖选区/组框、拖画布平移都算；状态源=stage 的 data-dragging，见 canvasDraggingFlag）。
        // 刻意用 visibility 而非条件卸载：里面是 TipTap 编辑器实例，卸载 = 丢未提交的输入 +
        // 每次拖动重建编辑器（拖动是最高频动作）。
        !inline && 'group-data-[dragging=true]/canvas:invisible',
      )}
      style={{
        transform: inline ? undefined : `translateX(${shiftX}px) translateX(-50%) scale(${1 / (canvasZoom || 1)})`,
        transformOrigin: 'top center',
        top: inline ? undefined : 'calc(100% + 14px)',
        ...({ '--audio-controls-gap': `${72 / (canvasZoom || 1)}px` } as React.CSSProperties),
        cursor: 'default',
        userSelect: 'none',
        touchAction: 'auto',
      }}
      onPointerDown={(event) => event.stopPropagation()}
      {...(acceptsDrop ? dropHandlers : {})}
    >
      <div
        data-inline-reference-dock={inline ? referenceDock : undefined}
        className={cn(
          'generation-canvas-v2-node__composer-card',
          isAudioKind && 'generation-canvas-v2-node__composer-card--audio',
          music && 'eleven-music-composer',
          inline ? 'node-inline-composer__card node-inline-composer__active' : 'relative flex flex-col gap-2.5 p-3 min-h-[150px] min-w-[360px] max-w-[880px] w-max',
          // 宽度内容驱动（w-max）：按底栏一行(锁+参数+生成钮)的真实宽长开，参数少则窄、多则宽，不塌不爆、不换行。
          // max-w-[880px] 兜底：现有最宽是 apimart Seedance 7 控件(model+变体+比例+清晰度+时长+seed+生成音频)
          // ≈810px，880 留头不触发截断；纯防极端（防 omni 模式参考槽行等异常撑爆）。实测 2026-06-16 校准。
          !inline && 'border border-oxlyc-line rounded-oxlyc bg-oxlyc-paper overflow-hidden shadow-oxlyc-md',
          'transition-[outline-color] duration-150',
          isDragOver && 'outline-2 outline-dashed outline-oxlyc-accent outline-offset-[-2px]',
        )}
        style={{ maxHeight: inline ? undefined : 400, cursor: 'default', touchAction: 'auto' }}
      >
      {(node.kind === 'video' || (node.kind === 'image' && isBlockingDiagram(node.meta))) && <ShotBlockingUsageList node={node} />}
      {music ? <ElevenMusicPanel key={`${node.id}:${node.meta?.modelKey}`} node={node} mode={musicMode} disabled={isGenerating} onExpand={openExpandedPrompt} onHold={setMusicHold}>
        {!inline && audioMode?.slots.length ? <NodeParameterControls node={node} section="references" onInsertMention={insertMention} browseAllRequest={browseAssetsRequest} /> : null}
      </ElevenMusicPanel> : elevenPurpose ? <ElevenLabsAudioPanel key={`${node.id}:${node.meta?.modelKey}`} node={node} cloneRef={cloneRef} onCloneReady={setCloneReady} onCloneModeChange={setCloneActive} busy={preparingVoice} /> : null}
      {!music && !inline && (hasReferenceControls || hasPromptPickerButton || showsPromptEditor) ? (
        <div className={cn(inline ? 'node-inline-composer__references' : 'flex w-0 min-w-full items-start gap-3')}>
          {hasReferenceControls ? (
            <div className={cn('min-w-0 flex-1')}>
              {elevenPurpose && showsPromptEditor ? <span className="text-caption text-oxlyc-ink-60">{uiText('speechDialogue')}</span> : null}
              <NodeParameterControls
                node={node}
                section="references"
                onInsertMention={insertMention}
                browseAllRequest={browseAssetsRequest}
                inline={inline}
              />
            </div>
          ) : null}
          <div className="ml-auto inline-flex shrink-0 items-center gap-0.5">
            {hasPromptPickerButton ? (
              <button
                ref={promptPickerButtonRef}
                type="button"
                className={cn(
                  'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-oxlyc-sm border-0 bg-transparent px-2',
                  'cursor-pointer text-oxlyc-ink-45 transition-[background,color,transform] duration-[var(--oxlyc-transition-fast)]',
                  'hover:-translate-y-0.5 hover:bg-oxlyc-ink-05 hover:text-oxlyc-accent',
                  promptPickerOpen && 'bg-oxlyc-ink-05 text-oxlyc-accent',
                )}
                aria-label={t('generationCommon.composer.openPromptLibrary')}
                aria-haspopup="menu"
                aria-expanded={promptPickerOpen}
                title={t('generationCommon.composer.promptLibrary')}
                onClick={togglePromptPicker}
              >
                <IconFileText size={15} stroke={1.8} aria-hidden="true" />
                <span className="text-caption font-medium leading-none">{t('generationCommon.composer.prompt')}</span>
              </button>
            ) : null}
            {showsPromptEditor && !inline ? (
              <button
                type="button"
                className="inline-grid h-7 w-7 place-items-center rounded-oxlyc-sm border-0 bg-transparent text-oxlyc-ink-45 hover:bg-oxlyc-ink-05 hover:text-oxlyc-accent"
                aria-label={t('generationCommon.composer.expandPrompt')}
                title={t('generationCommon.composer.expandPrompt')}
                onClick={openExpandedPrompt}
              >
                <IconMaximize size={15} stroke={1.7} aria-hidden="true" />
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
      <AnimatePresence initial={false}>
        {hasPromptPickerButton && promptPickerOpen ? (
          <BrowserPromptPickerPopover
            key="browser-prompt-picker"
            items={promptPickerItems}
            position={promptPickerPosition}
            onSelect={applyPromptPickerItem}
            setNodeRef={(popoverNode) => {
              promptPickerPopoverRef.current = popoverNode
            }}
          />
        ) : null}
      </AnimatePresence>
      {/* 参考区：图像/视频的参考槽，以及声音的「配音生成/转写」模式切换 + 转写的音频参考槽。 */}
      {!music && hasReferenceControls && !inline ? (
        // 样张 v4 .divider：参考区与描述之间一条极淡分隔线
        <div className={cn('h-px bg-oxlyc-line-soft')} />
      ) : null}
      {isTextKind && !Array.isArray(node.meta?.markdownPromptOptions) ? (
        <div className={cn('flex items-center gap-1')} role="group" aria-label={t('generationCommon.composer.generationMode')}>
          {TEXT_GEN_MODES.map((option) => (
            <button
              key={option.value}
              type="button"
              data-active={textGenMode === option.value ? 'true' : 'false'}
              onClick={(event) => {
                event.stopPropagation()
                updateNode(node.id, { meta: { ...(node.meta || {}), textGenMode: option.value } })
              }}
              className={cn(
                'h-[22px] rounded-full px-2.5 text-micro font-medium',
                'text-oxlyc-ink-60 hover:bg-oxlyc-ink-05',
                'data-[active=true]:bg-oxlyc-accent-soft data-[active=true]:text-oxlyc-accent',
              )}
            >
              {t(`generationCommon.${option.labelKey}`)}
            </button>
          ))}
        </div>
      ) : null}
      {/* 长 prompt 在编辑器内部滚动/换行；底栏永远贴底（卡宽确定，提示词在卡宽内自然换行，不撑爆）。 */}
      {/* 提示词至少 3 行高（min-h-[72px]）——参考区/底栏再多也不把它挤成 1 行（修③）；超长时本区滚动。 */}
      {/* 转写模式无台词输入（音频参考即输入）——隐藏 prompt，避免误导。 */}
      <div className={inline ? 'node-inline-composer__writing-row' : 'contents'}>
      {audioIsTranscribe || isTextKind ? null : (
        <div className={inline ? 'node-inline-composer__prompt-shell' : 'contents'}>
        <div
          data-canvas-text-scroll="true"
          className={cn(inline ? 'node-inline-composer__prompt' : 'relative h-24 min-h-24 max-h-24 w-0 min-w-full flex-none overflow-y-auto')}
          style={{ cursor: 'text' }}
          onDoubleClickCapture={(event) => {
            // Portaled text menus are not part of the textbox gesture area.
            if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return
            event.preventDefault()
            openExpandedPrompt(event)
          }}
        >
          <PromptEditor
            key={music ? musicMode : elevenPurpose || node.kind}
            className={cn(inline ? 'node-inline-composer__editor min-h-12' : 'min-h-24')}
            value={node.prompt || ''}
            placeholder={promptPlaceholder}
            editable
            onChange={(next) => updateNode(node.id, { prompt: next })}
            onBlur={() => { void persistActiveWorkbenchProjectNow().catch(() => {}) }}
            onReady={setPromptEditor}
            mentionCandidates={mentionCandidates}
            mentionSearch={mentionSearch}
            onMentionSelect={onMentionSelect}
            onBrowseAssets={hasReferenceControls ? browseAssets : undefined}
            onSaveSelectedText={(text) => requestSelectionPromptSave({ nodeId: node.id, text })}
            suggestionEnabled={!expandedPromptHost}
            onExpand={() => openExpandedPrompt()}
          />
        </div>
        </div>
      )}
      {music || elevenPurpose === 'stems' ? <ElevenMusicOptions node={node} mode={musicMode} disabled={isGenerating} issue={issue} /> : null}
      {inline ? <div className="node-inline-composer__references">
        <NodePromptReferenceRail orientation={referenceDock === 'left' ? 'vertical' : 'horizontal'} toggle={<ReferenceDockToggle node={node} />}>
          <NodeParameterControls node={node} section="references" onInsertMention={insertMention} browseAllRequest={expandedPromptHost ? 0 : browseAssetsRequest} inline />
        </NodePromptReferenceRail>
      </div> : null}
      {/* 底栏铺满卡宽（w-full）：生成钮 ml-auto 永远贴右。底栏恒单行——参数已主次分层（最常调的内联、
          其余收进 InlineParameterBar 的「更多」弹层，方案 B），不会再横排超长/截断/换行（D2 根治）。 */}
      <div className={cn(inline ? 'node-inline-composer__action-row' : 'flex items-center gap-2 mt-auto pt-1 shrink-0 w-full', isAudioKind && 'eleven-audio-actions')}>
        {inline ? <>
          {showsPromptEditor ? <div className={cn('node-inline-composer__tools', videoReferences && 'node-inline-composer__tools--stacked')}>
            <button type="button" data-inline-expand className="node-inline-composer__icon-button node-inline-composer__expand" aria-label={t('generationCommon.composer.expandPrompt')} title={t('generationCommon.composer.expandPrompt')} onClick={openExpandedPrompt}><IconMaximize size={18} /></button>
            {videoReferences ? <MagicReferenceButton node={node} assets={linkAssets} sceneLooks={sceneLooks} assetsLoading={projectAssetsLoading} compact
              onChooseModel={() => anchorRef.current?.querySelector<HTMLButtonElement>('.node-inline-composer__model')?.click()} /> : null}
          </div> : null}
        </> : null}
        <div className={inline ? 'node-inline-composer__run-controls' : 'contents'}>
        {!inline ? <NodeParameterControls
          node={node}
          section="parameters"
          composerAttachmentSide="bottom"
        /> : null}
        {(() => {
          const videoArchetype = !canGenerateNow && nodeExecutionKind === 'video' ? archetypeForNode(node) : null
          const videoMode = videoArchetype ? currentArchetypeMode(videoArchetype,node.meta ?? {}) : undefined
          const videoSlots = videoMode?.slots
          const videoHint = videoMode?.intent !== 'single' && videoMode?.intent !== 'firstlast' && videoSlots?.some(slot => slot.kind === 'image_ref')
            ? t('generationCommon.composer.videoImageReferenceRequired')
            : videoMode?.intent === 'single' || videoMode?.intent === 'firstlast' || videoSlots?.some(slot => slot.kind === 'first_frame') || (!videoSlots && !acceptsDrop)
              ? t('generationCommon.composer.videoFirstFrameRequired') : t('generationCommon.composer.videoReferenceRequired')
          const disabledReason = !canGenerateNow && !isGenerating
            ? musicHold || issue || (music || elevenPurpose === 'stems' ? (musicMode === 'video_music' ? '请先连接或上传视频。' : '请先连接或上传音频。') : '') ||
              (cloneRequired || cloneActive ? '请补齐声音样本和音色名称；如需声音验证，请先在官网完成。' : nodeExecutionKind === 'video'
              ? videoHint
              : nodeExecutionKind === 'image'
                ? acceptsDrop
                  ? t('generationCommon.composer.imageReferenceRequired')
                  : t('generationCommon.composer.imageConnectionRequired')
                : t('generationCommon.composer.unsupportedKind', { kind: node.kind }))
            : undefined
          const title = disabledReason
            ?? (isGenerating
              ? t('generationCommon.composer.generating')
              : hasPendingRefs
                ? t('generationCommon.composer.generateReferencesFirst')
                : hasResult
                  ? t('generationCommon.composer.regenerate')
                  : t('generationCommon.composer.generate'))
          return (
            <NodeGenerateButton
              cost={cost} kind={nodeExecutionKind} enabled={canGenerateNow} loading={isGenerating || preparingVoice}
              title={title} disabledReason={disabledReason} onClick={handleGenerate}
              label={elevenPurpose ? audioMode?.id === 'conversion' ? uiText('convertVoice') : elevenPurpose === 'stems' ? uiText('separateStems') : musicMode === 'extract_music' ? uiText('musicExtractAction') : music ? uiText('generateMusic') : uiText('generateSpeech') : hasResult ? t('generationCommon.composer.regenerate') : t('generationCommon.composer.generateAsset')}
            />
          )
        })()}
      </div>
      </div>
      </div>
      </div>
      {inline ? <div className="node-inline-composer__parameters"><NodeParameterControls node={node} section="parameters" inline composerAttachmentSide="bottom" quantity={variantCount} onQuantityChange={setVariantCount} quantityDisabled={isGenerating} /></div> : null}
      {isDragOver ? (
        <div
          className={cn(
            'generation-canvas-v2-node__composer-dropzone',
            'absolute inset-0 z-[10] flex items-center justify-center rounded-oxlyc',
            'bg-oxlyc-paper/[0.7] pointer-events-none',
          )}
          aria-hidden="true"
        >
          {/* pending 规范 #1:上传中统一品牌转圈,不再纯文字 */}
          <span className={cn('inline-flex items-center gap-1.5 text-caption text-oxlyc-ink-60')}>
            {isUploading ? <OxlycLoadingMark size={14} label={t('generationCommon.composer.uploading')} /> : null}
            {isUploading ? t('generationCommon.composer.uploadingEllipsis') : t('generationCommon.composer.dropToAddReference')}
          </span>
        </div>
      ) : null}
      </div>
      {expandedPromptHost ? (
        <ExpandedNodePromptEditor
          nodeId={node.id}
          key={elevenPurpose || node.kind}
          host={expandedPromptHost}
          renderReferences={(onInsertMention, browseAllRequest) => <NodeParameterControls node={node} section="references" onInsertMention={onInsertMention} browseAllRequest={browseAllRequest} inline />}
          value={node.prompt || ''}
          placeholder={promptPlaceholder}
          editable
          mentionCandidates={mentionCandidates}
          mentionSearch={mentionSearch}
          onMentionSelect={onMentionSelect}
          onBrowseAssets={hasReferenceControls ? browseAssets : undefined}
          onSaveSelectedText={(text) => requestSelectionPromptSave({ nodeId: node.id, text })}
          onChange={(next) => updateNode(node.id, { prompt: next })}
          onBlur={() => { void persistActiveWorkbenchProjectNow().catch(() => {}) }}
          onClose={closeExpandedPrompt}
        />
      ) : null}
    </NodeMentionScope>
  )
}
