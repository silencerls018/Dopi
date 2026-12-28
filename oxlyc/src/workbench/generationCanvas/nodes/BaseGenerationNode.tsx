import { useToolbarPresence } from './useToolbarPresence'
import { NodeFrame } from './NodeFrame'
import { NodeFocusContext, type NodeFocus } from './nodeFrameContext'
import React from 'react'
import { NodeStickers } from '../stickers/NodeStickers'
import { useCanvasPerformanceStore } from '../../../media/canvasPerformanceStore'
import { PerformanceVideoCover } from '../../../media/PerformanceVideoCover'
import { useTranslation } from 'react-i18next'
import { IconCheck, IconCopy, IconFile } from '@tabler/icons-react'
import { isRetiredCanvasKind } from '../../../../electron/shared/canvasControl'
import { legacyFileView } from './legacyFileView'
import ProvenancePanel from './ProvenancePanel'
import { ShotPreviewOverlays } from './ConvertShotToVideoButton'
import { resolveNodeRenderKind, isCardRenderKind } from './resolveRenderKind'
import ShotMountBadges from './render/ShotMountBadges'
import { getBuiltinCategoryById } from '../../project/projectCategories'
import { NodeCardBody } from './render/NodeCardBody'
import ImageCropGridOverlay from './render/ImageCropGridOverlay'
import NodeImageEditToolbar from './NodeImageEditToolbar'
import { ImageResultStackControls } from './ImageResultStack'
import { useNodeImageEditing } from './useNodeImageEditing'
import { useNodeDragResize } from './useNodeDragResize'
import { useNodeConnectionDrag } from './useNodeConnectionDrag'
import { DeferredInteractionPanel } from './DeferredInteractionPanel'
import { useMountedCards } from '../hooks/useNodeRelationships'
import { lazyWithChunkBoundary } from '../../../ui/chunkBoundary'
import {
  RemoveBackgroundPendingOverlay,
  RemoveBackgroundPendingPlaceholder,
  Scene3DPreviewLoading,
  EMPTY_BG_CLASS,
} from './render/CardCommon'
import { MagneticConnectionHandle } from './NodeConnectionHandles'
import { cn } from '../../../utils/cn'
import { DeferredNodeImage } from './DeferredNodeMedia'
import { NodeVideoPlaybackGuard } from './NodeVideoPlaybackGuard'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import type { GenerationNodeRenderProps } from './registry'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { canvasNodesById } from '../model/canvasNodesById'
import { NodeGeneratingOverlay } from './NodeGeneratingOverlay'
import { NodeGenerationPlaceholder } from './NodeGenerationPlaceholder'
import { NodeQueuedBadge } from './NodeQueuedBadge'
import { selectIsNodeQueued, useGenerationQueueStore } from '../runner/generationQueueStore'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { confirmAndRunNode } from '../runner/generationRunController'
import { retryLocalAssetImport } from '../adapters/assetImportAdapter'
import { NodeErrorReport } from './NodeErrorReport'
import { readCThinkRun } from './cthink/cthinkRun'
import { NodeRecoverableReport } from './NodeRecoverableReport'
import { WorkspaceNodeBody } from './WorkspaceNodeBody'
import { NodeAssetDownloadReport } from './NodeAssetDownloadReport'
import { retryRemoteResultLocalization } from '../runner/resultAssetLocalization'
import { dismissRecoverableNode, recoverNodeResult } from '../runner/recoverTaskActions'
import { WorkbenchButton } from '../../../design'
import { completeNodeConnection } from './completeNodeConnection'
import { isImageLikeGenerationNodeKind, usesMagneticConnectionHandles } from '../model/generationNodeKinds'
import { applyFixationMakeup, applySceneTurnaround } from '../fixation/buildFixationNode'
import { CrewContinuityBadge } from './CrewContinuityBadge'
import { TechnicalReviewBadge } from './TechnicalReviewBadge'
import {
  STATUS_LABEL,
  RESIZE_DIRECTIONS,
  getNodeSizeBounds,
  FOCUS_GENERATION_NODE_EVENT,
  resolveNodeVisualSize,
} from './nodeSizing'
import { nodeMediaMeasurements } from './nodeMediaMeasurements'
import { CanvasNodeTitle } from './CanvasNodeTitle'
import { ScriptDocumentNode } from './render/ScriptDocumentNode'
import { isScriptDocumentNode } from '../model/scriptDocument'
import { ShotBlockingButton } from './ShotBlockingButton'
import NodeInlineComposer from './NodeInlineComposer'
import { NodeComposerPin } from './NodeComposerPin'
import { useCanvasComposerPreference } from '../store/canvasComposerPreference'
import { usesInlineNodeComposer } from './inlineComposerLayout'
import { useNodeMediaPreview } from './useNodeMediaPreview'
import { useNodeVisualTagMenu } from './NodeVisualTagMenu'
import { NodeVisualTagOutline } from './NodeVisualTagOutline'
import { NODE_VISUAL_TAG_COLORS, readNodeVisualTag, resolveNodeLocalFile } from './nodeVisualTag'
import { isDepthVideoNode } from './depthVideoNode'
import { DepthVideoParameterPanel } from './DepthVideoParameterPanel'

export type BaseGenerationNodeProps = GenerationNodeRenderProps<GenerationCanvasNode>
const Scene3DNode = lazyWithChunkBoundary('3D 场景接口', () => import('../integrations/scene3d/Scene3DNode'))
const TextDocumentNode = lazyWithChunkBoundary('文本节点编辑器', () => import('./render/TextDocumentNode'))
const NodeGenerationComposer = lazyWithChunkBoundary('节点生成面板', () => import('./NodeGenerationComposer'))
function NodeBodyLoading(): React.JSX.Element {
  return <div className="h-full w-full rounded-oxlyc bg-oxlyc-paper shadow-oxlyc-md ring-1 ring-inset ring-oxlyc-line" />
}

function BaseGenerationNodeImpl({
  node: savedNode,
  selected,
  readOnly = false,
  focusFlash = false,
}: Omit<BaseGenerationNodeProps, keyof NodeFocus>): React.JSX.Element {
  const { t } = useTranslation()
  const legacyFile = isRetiredCanvasKind(savedNode.kind)
  const node = legacyFile ? legacyFileView(savedNode) : savedNode
  const { selectNode, captureHistory, commitPersistedChange, moveNode, moveSelectedNodes, updateNode } =
    useGenerationCanvasStore.getState()
  const isMultiSelectActive = useGenerationCanvasStore((state) => state.selectedNodeIds.length > 1)
  const sourceNodeTitle = useGenerationCanvasStore((state) =>
    node.derivedFrom ? canvasNodesById(state.nodes).get(node.derivedFrom)?.title : undefined,
  )
  const sourceNodeCategoryId = useGenerationCanvasStore((state) =>
    node.derivedFrom ? canvasNodesById(state.nodes).get(node.derivedFrom)?.categoryId : undefined,
  )
  const sourceNodeExists = sourceNodeTitle !== undefined
  const pendingConnectionSourceSide = useGenerationCanvasStore((state) =>
    state.pendingConnectionSourceId === node.id ? state.pendingConnectionSourceSide : state.pendingConnectionSourceId ? 'target' : null,
  )
  const isPendingConnectionTarget = pendingConnectionSourceSide === 'target'
  const isPendingConnectionSource = pendingConnectionSourceSide !== null && !isPendingConnectionTarget
  const [provenanceOpen, setProvenanceOpen] = React.useState(false)
  const [imageStackOpen, setImageStackOpen] = React.useState(false)
  const { mediaPreviewControls, mediaPreviewDoubleClick, mediaPreviewHoverRef } = useNodeMediaPreview(node, selected && !isMultiSelectActive && !imageStackOpen, () => setProvenanceOpen(true))
  const imageToolbarVisible = selected && !isMultiSelectActive && !readOnly && !imageStackOpen
  const imageToolbarPresent = useToolbarPresence(imageToolbarVisible)
  const handleImageStackOpenChange = React.useCallback((nextOpen: boolean) => {
    setImageStackOpen(nextOpen)
  }, [])
  const sizeBounds = getNodeSizeBounds(node.kind, node.meta)

  const handleConnectionDragStart = useNodeConnectionDrag(node.id)

  const measurements = nodeMediaMeasurements(node, readOnly)

  const handleFocusSourceNode = React.useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.preventDefault()
      event.stopPropagation()
      if (!node.derivedFrom || typeof window === 'undefined') return
      window.dispatchEvent(new CustomEvent(FOCUS_GENERATION_NODE_EVENT, { detail: { nodeId: node.derivedFrom } }))
    },
    [node.derivedFrom],
  )

  const status = node.status || 'idle'
  const visualTag = readNodeVisualTag(node)
  const visualTagColor = visualTag ? NODE_VISUAL_TAG_COLORS[visualTag] : undefined
  const visualTagMenu = useNodeVisualTagMenu({ nodeId: node.id, disabled: readOnly, revealTarget: resolveNodeLocalFile(node) })
  const isAssetKind = node.kind === 'asset' || legacyFile
  const isWorkspace = node.kind === 'cthink' || node.kind === 'comfyui'
  const isDepthVideo = isDepthVideoNode(node)
  // renderKind 分发收口在 resolveRenderKind（纯函数,单测锁优先级:kind > categoryId）。
  const renderKind = resolveNodeRenderKind(node)
  const isCardKind = isCardRenderKind(renderKind)
  const isTextKind = node.kind === 'text'
  const isScriptFile = isScriptDocumentNode(node)
  const isLinkedMarkdownText = isTextKind && Array.isArray(node.meta?.markdownPromptOptions)
  const hasResult = Boolean(node.result?.url)
  const mediaPreviewPriority = selected || focusFlash
  const performanceMode = useCanvasPerformanceStore((state) => state.enabled)
  const isRemoveBackgroundPending =
    (node.status === 'queued' || node.status === 'running') && node.progress?.phase === 'remove-background'
  const visualSize = resolveNodeVisualSize(node)
  const inlineComposer = usesInlineNodeComposer(node) && !readOnly
  const composerPinned = useCanvasComposerPreference(state => state.pinned)
  const previewHeight = visualSize.height
  const { handlePointerDown, handlePointerMove, handlePointerUp, handleResizePointerDown, layoutLocked } = useNodeDragResize({
    node,
    selected,
    readOnly,
    isMultiSelectActive,
    sizeBounds,
    visualSize,
    selectNode,
    captureHistory,
    moveNode,
    moveSelectedNodes,
    updateNode,
    commitPersistedChange,
  })
  const isGenerating = status === 'queued' || status === 'running'
  const projectId = useProjectCanvasStore(state => state.projectId)
  const cthinkNotice = node.kind === 'cthink' && (status === 'error' || status === 'recoverable' || (status === 'idle' && !!readCThinkRun(node, projectId)))
  const canvasId = useProjectCanvasStore(state => state.activeCanvasId)
  const isQueued = useGenerationQueueStore(state => selectIsNodeQueued(state, node.id, { projectId, canvasId }))

  const sourceNodeLabel =
    sourceNodeTitle || (node.derivedFrom && !sourceNodeExists ? '源节点已不在当前项目' : node.derivedFrom || '')
  const sourceCategoryName = sourceNodeCategoryId ? getBuiltinCategoryById(sourceNodeCategoryId)?.name : null
  const independentCopyLabel =
    sourceCategoryName && sourceNodeExists
      ? `独立副本（来自 ${sourceCategoryName}·${sourceNodeLabel}）`
      : sourceNodeExists
        ? `独立副本（来自 ${sourceNodeLabel}）`
        : '独立副本（源节点已不存在）'
  // L3：待生成卡给镜头序号，让未选中的占位卡也能一眼分清哪个镜头（非 shots 返回 null）。
  const shotIndex = node.categoryId === 'shots' && typeof node.shotIndex === 'number' ? node.shotIndex : null
  // 切片2：镜头「挂了哪些设定卡」——不选中也能一眼看出挂了林夏/咖啡馆（可审计，免数连线）。
  const mountedCards = useMountedCards(node.id)

  const imageEditing = useNodeImageEditing(node, visualSize)
  const composerPin = selected && !readOnly && !isWorkspace && !isScriptFile && !legacyFile ? <NodeComposerPin pinned={composerPinned} /> : null
  const editableImageUrl =
    node.result?.type === 'image' &&
    (node.kind === 'image' || isAssetKind || isImageLikeGenerationNodeKind(node.kind))
      ? node.result.url
      : undefined
  const crop = editableImageUrl && imageEditing.editGrid !== null
    ? { gridSize: imageEditing.editGrid, imageUrl: editableImageUrl }
    : null
  const showImageResultStack = !crop && !isTextKind && Boolean(editableImageUrl)
  const useMagneticConnectionHandles = usesMagneticConnectionHandles(node.kind)

  return (
    <NodeFrame
      ref={inlineComposer ? undefined : mediaPreviewHoverRef}
      className={cn(
        'generation-canvas-v2-node',
        'absolute p-0 border-0 rounded-none bg-transparent shadow-none',
        'cursor-default select-none touch-none overflow-visible',
        'data-[selected=true]:z-[5]',
        'block group/node',
        node.result && ['image', 'video', 'audio'].includes(node.result.type) && 'group-data-[viewport-panning=true]/canvas:will-change-transform',
        'group-data-[canvas-overview=true]/canvas:[&:not([data-selected=true]):not(:focus-within)_[data-canvas-node-title=true]]:hidden',
      )}
      data-node-id={node.id}
      data-script-file={isScriptFile || undefined}
      data-kind={node.kind}
      data-text-card={isTextKind && visualSize.width <= 1024 && visualSize.height <= 1024 || undefined}
      data-audio-strip-node={renderKind === 'audio-strip' || undefined}
      data-media-layer={node.result?.type === 'image' || node.result?.type === 'video' || node.result?.type === 'audio' ? 'true' : undefined}
      data-selected={selected ? 'true' : 'false'}
      data-focus-flash={focusFlash ? 'true' : 'false'}
      data-status={status}
      style={{
        transform: `translate(${node.position.x}px, ${node.position.y}px)`,
        width: visualSize.width,
        height: visualSize.height,
        gridTemplateRows: `${previewHeight}px`,
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onContextMenu={visualTagMenu.onContextMenu}
    >
      {!isScriptFile && <CanvasNodeTitle node={node} editable={!readOnly} color={visualTagColor} mediaKind={inlineComposer ? node.kind === 'video' ? 'video' : 'image' : undefined} />}
      {!readOnly && node.kind === 'video' && !node.meta?.classificationMirrorOf && !node.meta?.projectReferenceProxy &&
        <ShotBlockingButton nodeId={node.id} title={node.title} />}
      {!crop && composerPin}
      <NodeVisualTagOutline color={visualTagColor} />
      <NodeStickers node={node} readOnly={readOnly} />
      {visualTagMenu.menu}
      {!readOnly ? (
        selected && useMagneticConnectionHandles && !isPendingConnectionSource ? (
          <>
            <MagneticConnectionHandle
              side="left"
              active={isPendingConnectionTarget || pendingConnectionSourceSide === 'left'}
              pendingTarget={isPendingConnectionTarget}
              onStart={handleConnectionDragStart}
              onComplete={(event) => {
                event.stopPropagation()
                completeNodeConnection(node.id)
              }}
            />
            <MagneticConnectionHandle
              side="right"
              active={isPendingConnectionTarget || pendingConnectionSourceSide === 'right'}
              pendingTarget={isPendingConnectionTarget}
              onStart={handleConnectionDragStart}
              onComplete={(event) => {
                event.stopPropagation()
                completeNodeConnection(node.id)
              }}
            />
          </>
        ) : (
          <>
            <WorkbenchButton
              className={cn(
                'generation-canvas-v2-node__handle generation-canvas-v2-node__handle--input',
                'absolute top-1/2 left-[-14px] inline-grid w-7 h-7 place-items-center p-0',
                'border-0 rounded-full bg-transparent -translate-y-1/2 cursor-crosshair',
                'opacity-80 transition-opacity duration-150 hover:opacity-100',
                'data-[active=true]:opacity-100',
              )}
              aria-label={
                isPendingConnectionTarget
                  ? t('generationCommon.node.connectHere')
                  : t('generationCommon.node.startConnection')
              }
              data-active={isPendingConnectionTarget ? 'true' : 'false'}
              onPointerDown={(event) => {
                if (isPendingConnectionTarget) {
                  event.stopPropagation()
                  return
                }
                handleConnectionDragStart(event, 'left')
              }}
              onClick={(event) => {
                event.stopPropagation()
                if (!isPendingConnectionTarget) return
                completeNodeConnection(node.id)
              }}
            >
              <span className="generation-canvas-v2-node__handle-dot" aria-hidden="true" />
            </WorkbenchButton>
            <WorkbenchButton
              className={cn(
                'generation-canvas-v2-node__handle generation-canvas-v2-node__handle--output',
                'absolute top-1/2 right-[-14px] inline-grid w-7 h-7 place-items-center p-0',
                'border-0 rounded-full bg-transparent -translate-y-1/2 cursor-crosshair',
                'opacity-80 transition-opacity duration-150 hover:opacity-100',
                'data-[active=true]:opacity-100',
              )}
              aria-label={t('generationCommon.node.startConnection')}
              data-active={isPendingConnectionSource ? 'true' : 'false'}
              onPointerDown={(event) => handleConnectionDragStart(event, 'right')}
            >
              <span className="generation-canvas-v2-node__handle-dot" aria-hidden="true" />
            </WorkbenchButton>
          </>
        )
      ) : null}

      {editableImageUrl && imageToolbarPresent && !isMultiSelectActive && !readOnly && !imageStackOpen ? (
        <NodeImageEditToolbar
          node={node}
          visible={imageToolbarVisible}
          editGrid={imageEditing.editGrid}
          imageOpBusy={imageEditing.imageOpBusy}
          {...(node.categoryId === 'scene' || node.kind === 'scene'
            ? { onSceneTurnaround: () => applySceneTurnaround(node) }
            : { onMakeup: () => applyFixationMakeup(node) })}
          onGridSplit={(g) => imageEditing.openEdit(g)}
          onCrop={() => imageEditing.openEdit(1)}
          onTransform={(op) => void imageEditing.handleImageTransform(op)}
          onRemoveBackground={() => void imageEditing.handleRemoveBackground()}
          removeBackgroundBusy={isRemoveBackgroundPending}
          onOpenProvenance={() => setProvenanceOpen(true)}
        />
      ) : null}
      {mediaPreviewControls}
      <header
        className={cn(
          'generation-canvas-v2-node__header',
          'absolute top-[10px] left-[10px] right-[10px] z-[2]',
          'flex items-center justify-start gap-2 min-h-0 p-0',
          'pointer-events-auto cursor-grab',
        )}
      >
        {isGenerating ? (
          <span
            className={cn(
              'text-micro font-medium tracking-[0.06em] uppercase',
              'py-[3px] px-2 rounded-oxlyc-sm backdrop-blur-[8px]',
              'bg-oxlyc-paper/[0.82] text-oxlyc-ink-60',
              node.progress?.message && !isRemoveBackgroundPending && 'sr-only',
              'data-[status=success]:text-workbench-success-ink data-[status=success]:bg-workbench-success-soft',
              'data-[status=error]:text-workbench-danger data-[status=error]:bg-workbench-danger-soft',
            )}
            data-status={status}
          >
            {(isGenerating && node.progress?.message) || STATUS_LABEL[status] || status}
          </span>
        ) : null}
        {node.kind === 'video' && Boolean(node.meta?.crewContinuity || node.meta?.crewSuperseded) && <CrewContinuityBadge node={node} />}
        <TechnicalReviewBadge meta={node.meta} />
        {/* E.2C-25 副本角标：跨分类独立副本永久显示（derivedFrom 仅承载此语义；同分类重生成在 regeneratedFrom）。 */}
        {node.derivedFrom ? (
          <button
            type="button"
            className="generation-canvas-v2-node__derived-badge"
            aria-label={
              sourceNodeExists
                ? t('generationCommon.node.locateSource', { source: sourceNodeLabel })
                : t('generationCommon.node.sourceNoLongerExists')
            }
            title={independentCopyLabel}
            disabled={!sourceNodeExists}
            onClick={handleFocusSourceNode}
            onPointerDown={(event) => event.stopPropagation()}
          >
            <IconCopy size={13} stroke={1.8} aria-hidden="true" />
            <span>{t('generationCommon.node.independentCopy')}</span>
          </button>
        ) : null}
      </header>

      {/* 切片2：镜头挂载的设定卡徽章——不选中也能一眼看「挂了谁」（卡节点不显，组件空挂载自返 null）。 */}
      {!isCardKind ? <ShotMountBadges cards={mountedCards} /> : null}

      {provenanceOpen ? <ProvenancePanel node={node} open onClose={() => setProvenanceOpen(false)} /> : null}

      {/* 失败态：错误卡铺满节点正文（absolute inset-0 z-[5]），盖占位底纹但不挡 composer/resize/handles。 */}
      {status === 'error' && node.error && !cthinkNotice ? (
        <NodeErrorReport
          message={node.error} meta={node.meta}
          audioStrip={renderKind === 'audio-strip'}
          onRetry={
            isAssetKind && node.meta?.source === 'clipboard-url'
              ? undefined
              : () => {
                  void (node.meta?.retryableImport === true
                    ? retryLocalAssetImport(node.id)
                    : confirmAndRunNode(node.id))
                }
          }
        />
      ) : null}

      {status === 'recoverable' && !cthinkNotice ? (
        <NodeRecoverableReport node={node}
          onRecover={() => recoverNodeResult(node.id)}
          onDismiss={() => dismissRecoverableNode(node.id)}
        />
      ) : null}

      {status === 'success' && node.result?.downloadStatus === 'failed' ? (
        <NodeAssetDownloadReport onRetry={() => retryRemoteResultLocalization(node.id)} />
      ) : null}

      {/* [DESIGN-CARDS-07] 卡片分发抽到 NodeCardBody（R9 治巨壳）：非 shots 分类共用外壳只换 body。 */}
      {isCardKind ? <NodeCardBody renderKind={renderKind} node={node} readOnly={readOnly} measurements={measurements}
        mediaRef={inlineComposer ? mediaPreviewHoverRef : undefined}
        mediaProps={renderKind === 'whiteboard-card' ? undefined : mediaPreviewDoubleClick} /> : null}

      {/* 文本和卡片已有专属内容，不再额外挂载隐藏的媒体预览。 */}
      {isTextKind ? (
        <div className="w-full h-full" data-focus-body="text">
          <React.Suspense fallback={<NodeBodyLoading />}>
            {isScriptFile ? <ScriptDocumentNode node={node} readOnly={readOnly} /> : <TextDocumentNode node={node} />}
          </React.Suspense>
        </div>
      ) : null}

      {!isCardKind && !isTextKind && <div
        data-focus-body={cthinkNotice ? undefined : 'preview'}
        className={cn(
          'generation-canvas-v2-node__preview',
          inlineComposer && composerPinned && 'node-inline-composer__media',
          inlineComposer && node.kind === 'video' && 'node-inline-composer__media--video',
          'relative w-full h-full min-h-0 overflow-hidden',
          // ring=中性细描边（box-shadow，零布局位移）：缩小/密集时卡片有边界、不糊进浅色画布（②）。
          'rounded-oxlyc shadow-oxlyc-md cursor-grab touch-none ring-1 ring-inset ring-oxlyc-line',
          !hasResult && EMPTY_BG_CLASS,
          isGenerating &&
            node.progress?.phase === 'clipboard-import' &&
            'ring-oxlyc-accent/50 [animation:_remove-bg-pulse_1.2s_ease-in-out_infinite]',
        )}
        draggable={false}
        ref={inlineComposer ? mediaPreviewHoverRef : undefined}
        {...mediaPreviewDoubleClick}
      >
        {isWorkspace ? (
          <React.Suspense fallback={<NodeBodyLoading />}><WorkspaceNodeBody node={node} selected={selected} readOnly={readOnly} /></React.Suspense>
        ) : node.kind === 'scene3d' ? (
          <React.Suspense fallback={<Scene3DPreviewLoading />}>
            <Scene3DNode node={node} width={visualSize.width} height={previewHeight} readOnly={readOnly} />
          </React.Suspense>
        ) : legacyFile && !hasResult ? (
          <div className="grid h-full place-items-center p-4 text-caption text-oxlyc-ink-60">
            {t('generationCommon.node.legacyFileMissing')}
          </div>
        ) : node.result?.url ? (
          node.result.type === 'model3d' ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 bg-oxlyc-paper p-4 text-caption text-oxlyc-ink-60">
              <IconFile size={32} stroke={1.5} aria-hidden="true" />
              <span className="max-w-full truncate">{node.result.assetName || node.title || 'GLB'}</span>
            </div>
          ) : node.result.type === 'video' && performanceMode ? (
            <PerformanceVideoCover url={node.result.url} duration={typeof node.meta?.videoDuration === 'number' ? node.meta.videoDuration : undefined} onDimensions={measurements.onNaturalSize} />
          ) : node.result.type === 'video' ? (
            // 播放守卫：decode 失败自动转码自愈一次（HEVC 存量/供应商 HEVC 产物），修不了给人话原因。
            <NodeVideoPlaybackGuard
              nodeId={node.id}
              generating={isGenerating}
              rawUrl={node.result.url}
              data-node-preview-video="true"
              className={cn('w-full h-full min-h-0 object-contain pointer-events-none', 'bg-oxlyc-ink-05 select-none')}
              priority={mediaPreviewPriority}
              crossOrigin="use-credentials"
              muted
              playsInline
              preload="metadata"
              draggable={false}
              onLoadedMetadata={(event) => {
                measurements.onNaturalSize(
                  event.currentTarget.videoWidth,
                  event.currentTarget.videoHeight,
                  event.currentTarget.duration,
                )
              }}
            />
          ) : (
            <DeferredNodeImage
              readOnly={readOnly}
              className={cn(
                'w-full h-full min-h-0 object-contain pointer-events-none',
                'select-none',
                isRemoveBackgroundPending && 'blur-sm scale-[1.02] transition-[filter,opacity]',
                isRemoveBackgroundPending && '[animation:_remove-bg-pulse_1.5s_ease-in-out_infinite]',
              )}
              src={node.result.url}
              previewSrc={node.result.thumbnailUrl}
              displayWidth={visualSize.width}
              priority={mediaPreviewPriority}
              alt=""
              {...measurements}
            />
          )
        ) : isRemoveBackgroundPending ? (
          <RemoveBackgroundPendingPlaceholder title={node.title} progress={node.progress?.percent} />
        ) : isGenerating ? null : (
          <NodeGenerationPlaceholder node={node} inline={inlineComposer} selected={selected} />
        )}
        <ShotPreviewOverlays node={node} selected={selected} readOnly={readOnly} shotIndex={shotIndex} hasResult={hasResult} isGenerating={isGenerating} />
        {isRemoveBackgroundPending && hasResult ? (
          <RemoveBackgroundPendingOverlay message={node.progress?.message} progress={node.progress?.percent} />
        ) : null}
      </div>}
      {/* 编辑控件和图钉保留在节点层，供卡片和媒体预览共用。 */}
      {crop ? (
        <ImageCropGridOverlay
          {...crop}
          onConfirm={(result) => void imageEditing.handleEditConfirm(result)}
          onCancel={imageEditing.cancelEdit}
        >
          {composerPin}
        </ImageCropGridOverlay>
      ) : null}
      {showImageResultStack ? (
        <ImageResultStackControls
          node={node}
          readOnly={readOnly}
          cardLayout={isCardKind}
          selected={selected && !isMultiSelectActive}
          visualWidth={visualSize.width}
          visualHeight={visualSize.height}
          onOpenChange={handleImageStackOpenChange}
        />
      ) : null}

      {imageStackOpen && showImageResultStack ? (
        <span
          className={cn(
            'node-stack-primary pointer-events-none absolute right-2 top-2 z-[9] inline-flex h-7 items-center gap-1 rounded-full px-2',
            'border-0 bg-oxlyc-ink text-micro font-medium text-oxlyc-paper shadow-oxlyc-sm',
          )}
        >
          <IconCheck size={13} stroke={2.2} />
          {t('generationCommon.node.primaryImage')}
        </span>
      ) : null}

      {isGenerating && !isRemoveBackgroundPending ? <NodeGeneratingOverlay node={node} /> : null}
      {isQueued && !isGenerating ? <NodeQueuedBadge /> : null}

      {/* 完整编辑器仅单选时挂载；常驻区域在未选中时用轻量内容。多选不挂完整编辑器——否则每个选中节点都弹自己的
          大 composer 层叠糊成一片(用户反馈 bug，根因收口此唯一挂载入口)。批量生成走选中浮条。 */}
      {inlineComposer ? <NodeInlineComposer node={node} selected={selected && !isMultiSelectActive && !imageStackOpen} pinned={composerPinned} visualSize={visualSize} /> : null}
      {!inlineComposer && selected &&
      !isMultiSelectActive &&
      !readOnly &&
      !imageStackOpen &&
      node.kind !== 'scene3d' &&
      node.kind !== 'whiteboard' &&
      !isWorkspace &&
      !isLinkedMarkdownText &&
      !isScriptFile &&
      !isAssetKind &&
      !isDepthVideo ? (
        <DeferredInteractionPanel><React.Suspense fallback={null}>
          <NodeGenerationComposer node={node} visualSize={visualSize} />
        </React.Suspense></DeferredInteractionPanel>
      ) : null}
      {selected && !isMultiSelectActive && !readOnly && isDepthVideo ? <DeferredInteractionPanel><DepthVideoParameterPanel node={node} /></DeferredInteractionPanel> : null}
      {selected && !readOnly && !layoutLocked && !isScriptFile && renderKind !== 'audio-strip'
        ? RESIZE_DIRECTIONS.map((direction) => (
            <WorkbenchButton
              key={direction}
              className={cn(
                'generation-canvas-v2-node__resize-zone',
                `generation-canvas-v2-node__resize-zone--${direction}`,
                'absolute z-[6] p-0 border-0 bg-transparent',
                'focus-visible:outline-2 focus-visible:outline-oxlyc-accent focus-visible:outline-offset-2',
                (direction === 'n' || direction === 's') && 'left-[10px] w-[calc(100%-20px)] h-[10px] cursor-ns-resize',
                direction === 'n' && 'top-[-5px]',
                direction === 's' && 'bottom-[-5px]',
                (direction === 'e' || direction === 'w') && 'top-[10px] w-[10px] h-[calc(100%-20px)] cursor-ew-resize',
                direction === 'e' && 'right-[-5px]',
                direction === 'w' && 'left-[-5px]',
                (direction === 'ne' || direction === 'nw' || direction === 'se' || direction === 'sw') && 'w-4 h-4',
                (direction === 'ne' || direction === 'sw') && 'cursor-nesw-resize',
                (direction === 'nw' || direction === 'se') && 'cursor-nwse-resize',
                direction === 'ne' && 'top-[-8px] right-[-8px]',
                direction === 'nw' && 'top-[-8px] left-[-8px]',
                direction === 'se' && 'right-[-8px] bottom-[-8px]',
                direction === 'sw' && 'bottom-[-8px] left-[-8px]',
              )}
              aria-label={t('generationCommon.node.resizeAria', { direction })}
              style={isLinkedMarkdownText && direction.length === 2 ? {
                width: 32,
                height: 32,
                ...(direction.includes('n') ? { top: -16 } : { bottom: -16 }),
                ...(direction.includes('w') ? { left: -16 } : { right: -16 }),
              } : undefined}
              title={t('generationCommon.node.resize')}
              onPointerDown={handleResizePointerDown(direction)}
            >
              {isLinkedMarkdownText && direction === 'se' ? (
                <span aria-hidden="true" className="pointer-events-none absolute bottom-3 right-3 h-3 w-3 rounded-br-sm border-b-2 border-r-2 border-oxlyc-ink-60" />
              ) : null}
            </WorkbenchButton>
          ))
        : null}
    </NodeFrame>
  )
}

const NodeContent = React.memo(BaseGenerationNodeImpl)
const BaseGenerationNode = React.memo(
  function BaseGenerationNode({ dimmed, secondHop, appear, ...content }: BaseGenerationNodeProps) {
    return <NodeFocusContext.Provider value={{ dimmed, secondHop, appear }}>
      <NodeContent {...content} />
    </NodeFocusContext.Provider>
  },
  (prev, next) =>
    prev.node === next.node &&
    prev.selected === next.selected &&
    prev.dimmed === next.dimmed &&
    prev.secondHop === next.secondHop &&
    prev.readOnly === next.readOnly &&
    prev.focusFlash === next.focusFlash &&
    prev.appear === next.appear,
)
BaseGenerationNode.displayName = 'BaseGenerationNode'
export default BaseGenerationNode
