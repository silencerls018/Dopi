import React from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../utils/cn'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { NODE_DRAG_MIME } from './groupDragDisclosure'

const SHORT_LABEL_KINDS = new Set<GenerationCanvasNode['kind']>([
  'text',
  'character',
  'scene',
  'image',
  'keyframe',
  'video',
  'shot',
  'output',
  'panorama',
])

type Props = {
  node: GenerationCanvasNode
  active?: boolean
  depth?: number
  onSelect?: (nodeId: string) => void
  onDragStartNode?: (nodeId: string) => void
  onContextMenu?: (event: React.MouseEvent<HTMLButtonElement>, nodeId: string) => void
}

export default function NodeItem({
  node,
  active = false,
  depth = 0,
  onSelect,
  onDragStartNode,
  onContextMenu,
}: Props): JSX.Element {
  const { t } = useTranslation()
  const shortKind = SHORT_LABEL_KINDS.has(node.kind) ? node.kind : 'fallback'
  const handleDragStart = React.useCallback(
    (event: React.DragEvent<HTMLButtonElement>) => {
      event.dataTransfer.setData(NODE_DRAG_MIME, node.id)
      event.dataTransfer.effectAllowed = 'move'
      onDragStartNode?.(node.id)
    },
    [node.id, onDragStartNode],
  )

  const handleClick = React.useCallback(() => {
    onSelect?.(node.id)
  }, [node.id, onSelect])

  return (
    <button
      type="button"
      draggable
      onDragStart={handleDragStart}
      onClick={handleClick}
      onContextMenu={(event) => onContextMenu?.(event, node.id)}
      data-node-id={node.id}
      data-active={active ? 'true' : 'false'}
      className={cn(
        'w-full flex items-center gap-2 rounded-oxlyc-sm px-2 py-1.5 text-left transition-colors',
        'text-micro leading-tight border border-transparent',
        active ? 'bg-oxlyc-ink-10 text-oxlyc-accent' : 'text-oxlyc-ink-60 hover:bg-oxlyc-ink-05 hover:text-oxlyc-ink',
      )}
      style={{ paddingLeft: `${8 + depth * 10}px` }}
      title={node.title || node.id}
    >
      <span
        className="grid place-items-center h-4 w-4 shrink-0 rounded-oxlyc-sm bg-oxlyc-ink-05 text-micro text-oxlyc-ink-40"
        aria-hidden
      >
        {t(`libraries.sidebar.nodeKindShort.${shortKind}`)}
      </span>
      <span className="min-w-0 flex-1 truncate">{node.title || node.id}</span>
      {node.derivedFrom ? (
        <span
          className="shrink-0 rounded-full bg-oxlyc-accent/10 px-1.5 py-0.5 text-micro text-oxlyc-accent"
          title={t('sidebar.derivedNode')}
        >
          ↩
        </span>
      ) : null}
    </button>
  )
}
