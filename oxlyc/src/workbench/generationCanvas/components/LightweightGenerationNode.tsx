import React from 'react'
import { NewNodeHighlight } from './newNodes/NewNodeHighlight'
import { isRetiredCanvasKind } from '../../../../electron/shared/canvasControl'
import { legacyFileView } from '../nodes/legacyFileView'
import { NodeStickers } from '../stickers/NodeStickers'
import { useTranslation } from 'react-i18next'
import { cn } from '../../../utils/cn'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { getNodeSize } from './generationCanvasGeometry'
import { CanvasNodeTitle } from '../nodes/CanvasNodeTitle'
import { ShotBlockingButton } from '../nodes/ShotBlockingButton'
import { useNodeVisualTagMenu } from '../nodes/NodeVisualTagMenu'
import { NodeVisualTagOutline } from '../nodes/NodeVisualTagOutline'
import { NODE_VISUAL_TAG_COLORS, readNodeVisualTag, resolveNodeLocalFile } from '../nodes/nodeVisualTag'
import { DeferredNodeImage } from '../nodes/DeferredNodeMedia'
import { PerformanceVideoCover } from '../../../media/PerformanceVideoCover'
import { getNodeSizeBounds, resolveNodeVisualSize } from '../nodes/nodeSizing'
import { useNodeDragResize } from '../nodes/useNodeDragResize'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { nodeMediaMeasurements } from '../nodes/nodeMediaMeasurements'
import { usesInlineNodeComposer } from '../nodes/inlineComposerLayout'

/**
 * Overview cards share the existing image/cover cache, without generation
 * composers, reference resolution or video decoders. Selection restores editing.
 */
function LightweightGenerationNodeImpl({
  node: savedNode,
  selected,
  appear,
  dimmed,
  secondHop,
  onSelect,
  onInteractionChange,
  readOnly = false,
}: {
  node: GenerationCanvasNode
  selected: boolean
  appear: boolean
  dimmed: boolean
  secondHop?: boolean
  onSelect: (nodeId: string, additive: boolean) => void
  onInteractionChange: (nodeId: string | null) => void
  readOnly?: boolean
}): React.JSX.Element {
  const { t } = useTranslation()
  const node = isRetiredCanvasKind(savedNode.kind) ? legacyFileView(savedNode) : savedNode
  const size = getNodeSize(node)
  const visualSize = resolveNodeVisualSize(node)
  const measurements = nodeMediaMeasurements(node, readOnly)
  const mediaKind = node.result?.url && (node.result.type === 'image' || node.result.type === 'video') ? node.result.type : undefined
  const status = node.status || 'idle'
  const emptyMedia = status === 'idle' && !node.result?.url && usesInlineNodeComposer(node)
    ? node.kind === 'video' ? 'video' : 'image'
    : undefined
  const visualTag = readNodeVisualTag(node)
  const visualTagColor = visualTag ? NODE_VISUAL_TAG_COLORS[visualTag] : undefined
  const visualTagMenu = useNodeVisualTagMenu({ nodeId: node.id, disabled: readOnly, revealTarget: resolveNodeLocalFile(node) })
  const pointerCleanup = React.useRef<(() => void) | null>(null)
  // Actions are stable; an overview card needs no subscription to the full graph.
  const actions = useGenerationCanvasStore.getState()
  const drag = useNodeDragResize({
    node, selected, readOnly, isMultiSelectActive: actions.selectedNodeIds.length > 1,
    sizeBounds: getNodeSizeBounds(node.kind, node.meta), visualSize,
    selectNode: (id, additive) => onSelect(id, !!additive),
    captureHistory: actions.captureHistory, moveNode: actions.moveNode,
    moveSelectedNodes: actions.moveSelectedNodes, updateNode: actions.updateNode,
    commitPersistedChange: actions.commitPersistedChange,
  })
  React.useEffect(() => () => {
    if (pointerCleanup.current) {
      pointerCleanup.current()
      onInteractionChange(null)
    }
  }, [onInteractionChange])
  const statusLabel =
    status === 'queued'
      ? t('generationCommon.lightweightNode.queued')
      : status === 'running'
        ? node.progress?.message || t('generationCommon.lightweightNode.running')
        : status === 'error'
          ? t('generationCommon.lightweightNode.error')
          : status === 'success'
            ? t('generationCommon.lightweightNode.success')
            : t('generationCommon.lightweightNode.idle')
  return (
    <div
      role="group"
      aria-label={node.title || t('generationCommon.lightweightNode.untitled')}
      className={cn(
        'generation-canvas-v2-node',
        'absolute p-0 border-0 rounded-none bg-transparent shadow-none',
        'cursor-pointer select-none touch-none overflow-visible',
        'block',
      )}
      data-node-id={node.id}
      data-kind={node.kind}
      data-render-mode="lightweight"
      data-selected={selected ? 'true' : undefined}
      data-selection-dimmed={dimmed ? 'true' : undefined}
      data-selection-second-hop={secondHop || undefined}
      data-status={status}
      style={{
        transform: `translate(${node.position.x}px, ${node.position.y}px)`,
        width: size.width,
        height: size.height,
        '--focus-preview-width': mediaKind ? `${visualSize.width}px` : undefined,
        '--focus-preview-height': mediaKind ? `${visualSize.height}px` : undefined,
      } as React.CSSProperties}
      onPointerDown={(event) => {
        if (event.button !== 0) return
        event.stopPropagation()
        if (readOnly) { drag.handlePointerDown(event); return }
        onInteractionChange(node.id)
        drag.handlePointerDown(event)
        pointerCleanup.current?.()
        const origin = event.currentTarget
        const pointerId = event.pointerId
        const finish = (up: PointerEvent) => {
          if (up.pointerId !== pointerId) return
          drag.handlePointerUp({
            currentTarget: origin, pointerId, clientX: up.clientX, clientY: up.clientY, buttons: up.buttons,
            preventDefault: () => up.preventDefault(), stopPropagation: () => up.stopPropagation(),
          })
          pointerCleanup.current?.()
          onInteractionChange(null)
        }
        const blur = () => finish({ pointerId, clientX: event.clientX, clientY: event.clientY, buttons: 0, preventDefault() {}, stopPropagation() {} } as PointerEvent)
        window.addEventListener('pointerup', finish, true)
        window.addEventListener('pointercancel', finish, true)
        window.addEventListener('blur', blur)
        pointerCleanup.current = () => {
          window.removeEventListener('pointerup', finish, true)
          window.removeEventListener('pointercancel', finish, true)
          window.removeEventListener('blur', blur)
          pointerCleanup.current = null
        }
      }}
      onPointerMove={drag.handlePointerMove}
      onContextMenu={visualTagMenu.onContextMenu}
    >
      {appear && <NewNodeHighlight id={node.id} size={visualSize} />}
      <CanvasNodeTitle node={node} editable={!readOnly} color={visualTagColor} mediaKind={mediaKind ?? emptyMedia} />
      {!readOnly && node.kind === 'video' && !node.meta?.classificationMirrorOf && !node.meta?.projectReferenceProxy &&
        <ShotBlockingButton nodeId={node.id} title={node.title} />}
      <NodeVisualTagOutline color={visualTagColor} />
      <NodeStickers node={node} readOnly={readOnly} />
      {visualTagMenu.menu}
      {mediaKind ? <div
        className="generation-canvas-v2-node__preview relative overflow-hidden rounded-oxlyc border border-oxlyc-line bg-oxlyc-paper/90"
        style={{ width: visualSize.width, height: visualSize.height }}
        data-lightweight-media={mediaKind}
        data-focus-body="preview"
      >
        {mediaKind === 'image' ? <DeferredNodeImage
          src={node.result!.url!} previewSrc={node.result?.thumbnailUrl}
          {...measurements}
          displayWidth={visualSize.width} alt="" className="h-full w-full object-contain pointer-events-none select-none"
        /> : <PerformanceVideoCover url={node.result!.url!}
          duration={typeof node.meta?.videoDuration === 'number' ? node.meta.videoDuration : node.result?.durationSeconds}
          onDimensions={measurements.onNaturalSize} />}
      </div> : <div
        data-focus-body="summary"
        data-empty-media={emptyMedia}
        className={cn(
          'w-full h-full overflow-hidden rounded-oxlyc border border-oxlyc-line',
          'bg-oxlyc-paper/90 shadow-oxlyc-sm',
          'grid grid-rows-[4px_minmax(0,1fr)]',
        )}
      >
        <div
          className={cn(
            'w-full',
            status === 'error'
              ? 'bg-workbench-danger'
              : status === 'success'
                ? 'bg-workbench-success'
                : status === 'queued' || status === 'running'
                  ? 'bg-oxlyc-accent'
                  : 'bg-oxlyc-ink-20',
          )}
        />
        <div className="min-w-0 min-h-0 p-3 flex flex-col justify-between gap-2">
          <div className="min-w-0 max-w-[50%] truncate text-body-sm font-medium text-oxlyc-ink" title={node.title || ''}>
            {node.title || t('generationCommon.lightweightNode.untitled')}
          </div>
        </div>
      </div>}
      <span className="pointer-events-none absolute left-2 max-w-[calc(100%-16px)] truncate rounded bg-oxlyc-paper/90 px-2 py-1 text-micro text-oxlyc-ink-60"
        style={{ bottom: mediaKind ? size.height - visualSize.height + 8 : 8 }} data-lightweight-status={status}>{statusLabel}</span>
    </div>
  )
}

// 远景模式通常意味着 80+ 节点。父画布因单个生成进度 tick 更新时，未变化的轻量节点
// 必须保持静止，否则“降级渲染”反而会一次重画整片节点。
export const LightweightGenerationNode = React.memo(
  LightweightGenerationNodeImpl,
  (prev, next) => (
    prev.node === next.node &&
    prev.selected === next.selected &&
    prev.appear === next.appear &&
    prev.dimmed === next.dimmed &&
    prev.secondHop === next.secondHop &&
    prev.readOnly === next.readOnly &&
    prev.onSelect === next.onSelect &&
    prev.onInteractionChange === next.onInteractionChange
  ),
)
LightweightGenerationNode.displayName = 'LightweightGenerationNode'
