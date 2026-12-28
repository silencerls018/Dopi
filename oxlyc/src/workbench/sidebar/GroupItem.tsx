import React from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../utils/cn'
import type { GenerationCanvasNode, NodeGroup } from '../generationCanvas/model/generationCanvasTypes'
import {
  GROUP_DRAG_MIME,
  NODE_DRAG_EXPAND_DELAY_MS,
  NODE_DRAG_MIME,
  classifySidebarDrag,
} from './groupDragDisclosure'
import NodeItem from './NodeItem'

// 用户子组未指定颜色时的默认色点底色（暖灰半透明，与品牌一致）。
const DEFAULT_GROUP_TINT = 'rgba(160,132,90,0.18)'

type Props = {
  group: NodeGroup
  nodes: GenerationCanvasNode[]
  selectedNodeIds: string[]
  editing?: boolean
  onCommitName?: (groupId: string, name: string) => void
  onCancelEdit?: () => void
  onSelectNode?: (nodeId: string) => void
  onDropNode?: (nodeId: string, groupId: string) => void
  onDropGroup?: (activeGroupId: string, overGroupId: string) => void
  onContextMenu?: (event: React.MouseEvent<HTMLButtonElement>, groupId: string) => void
  onNodeContextMenu?: (event: React.MouseEvent<HTMLButtonElement>, nodeId: string) => void
}

export default function GroupItem({
  group,
  nodes,
  selectedNodeIds,
  editing = false,
  onCommitName,
  onCancelEdit,
  onSelectNode,
  onDropNode,
  onDropGroup,
  onContextMenu,
  onNodeContextMenu,
}: Props): React.JSX.Element {
  const { t } = useTranslation()
  const [expanded, setExpanded] = React.useState(!group.collapsed)
  const [dragOver, setDragOver] = React.useState(false)
  const expandTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  // 已提交/取消标记：避免 Enter/Escape 后 input 再 blur 触发二次提交。
  const settledRef = React.useRef(false)
  React.useEffect(() => {
    if (editing) settledRef.current = false
  }, [editing])

  const clearExpandTimer = React.useCallback(() => {
    if (expandTimerRef.current) clearTimeout(expandTimerRef.current)
    expandTimerRef.current = null
  }, [])

  React.useEffect(() => clearExpandTimer, [clearExpandTimer])

  const handleDragStart = React.useCallback(
    (event: React.DragEvent<HTMLButtonElement>) => {
      event.dataTransfer.setData(GROUP_DRAG_MIME, group.id)
      event.dataTransfer.effectAllowed = 'move'
    },
    [group.id],
  )

  const handleDragOver = React.useCallback(
    (event: React.DragEvent<HTMLDivElement>) => {
      const dragKind = classifySidebarDrag(Array.from(event.dataTransfer?.types || []))
      if (!dragKind) return
      event.preventDefault()
      event.dataTransfer.dropEffect = 'move'
      if (!dragOver) setDragOver(true)
      if (dragKind === 'node' && !expanded && !expandTimerRef.current) {
        expandTimerRef.current = setTimeout(() => {
          setExpanded(true)
          expandTimerRef.current = null
        }, NODE_DRAG_EXPAND_DELAY_MS)
      }
    },
    [dragOver, expanded],
  )

  const handleDrop = React.useCallback(
    (event: React.DragEvent<HTMLDivElement>) => {
      const nodeId = event.dataTransfer.getData(NODE_DRAG_MIME)
      const activeGroupId = event.dataTransfer.getData(GROUP_DRAG_MIME)
      clearExpandTimer()
      setDragOver(false)
      if (nodeId) {
        event.preventDefault()
        onDropNode?.(nodeId, group.id)
        return
      }
      if (activeGroupId && activeGroupId !== group.id) {
        event.preventDefault()
        onDropGroup?.(activeGroupId, group.id)
      }
    },
    [clearExpandTimer, group.id, onDropGroup, onDropNode],
  )

  const handleDragLeave = React.useCallback(
    (event: React.DragEvent<HTMLDivElement>) => {
      const nextTarget = event.relatedTarget
      if (nextTarget instanceof Node && event.currentTarget.contains(nextTarget)) return
      clearExpandTimer()
      setDragOver(false)
    },
    [clearExpandTimer],
  )

  return (
    <div
      className={cn(
        'rounded-oxlyc-sm border border-oxlyc-line/70 bg-oxlyc-paper/35',
        dragOver && 'ring-2 ring-oxlyc-accent/60',
      )}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {editing ? (
        <div className="w-full flex items-center gap-2 px-2 py-1.5 rounded-oxlyc-sm text-micro text-oxlyc-ink-60">
          <span className="w-3 text-micro text-oxlyc-ink-40" aria-hidden>
            {expanded ? '▾' : '▸'}
          </span>
          <span
            className="h-2.5 w-2.5 rounded-full border border-oxlyc-line shrink-0"
            style={{ backgroundColor: group.color || DEFAULT_GROUP_TINT }}
            aria-hidden
          />
          <input
            autoFocus
            defaultValue={group.name}
            aria-label={t('libraries.sidebar.subgroupName')}
            onFocus={(event) => event.currentTarget.select()}
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                settledRef.current = true
                onCommitName?.(group.id, event.currentTarget.value)
              } else if (event.key === 'Escape') {
                settledRef.current = true
                onCancelEdit?.()
              }
            }}
            onBlur={(event) => {
              if (!settledRef.current) {
                settledRef.current = true
                onCommitName?.(group.id, event.currentTarget.value)
              }
            }}
            className="min-w-0 flex-1 bg-transparent border-b border-oxlyc-accent/40 text-micro text-oxlyc-ink outline-none"
          />
        </div>
      ) : (
        <button
          type="button"
          draggable
          onDragStart={handleDragStart}
          onClick={() => setExpanded((value) => !value)}
          onContextMenu={(event) => onContextMenu?.(event, group.id)}
          aria-expanded={expanded}
          className={cn(
            'w-full flex items-center gap-2 px-2 py-1.5 text-left rounded-oxlyc-sm',
            'text-micro text-oxlyc-ink-60 hover:text-oxlyc-ink hover:bg-oxlyc-ink-05',
          )}
          title={group.name}
        >
          <span className="w-3 text-micro text-oxlyc-ink-40" aria-hidden>
            {expanded ? '▾' : '▸'}
          </span>
          <span
            className="h-2.5 w-2.5 rounded-full border border-oxlyc-line shrink-0"
            style={{ backgroundColor: group.color || DEFAULT_GROUP_TINT }}
            aria-hidden
          />
          <span className="min-w-0 flex-1 truncate">{group.name}</span>
          <span className="shrink-0 tabular-nums text-micro text-oxlyc-ink-40">{nodes.length}</span>
        </button>
      )}
      {expanded ? (
        <div className="pb-1">
          {nodes.length ? (
            nodes.map((node) => (
              <NodeItem
                key={node.id}
                node={node}
                active={selectedNodeIds.includes(node.id)}
                depth={1}
                onSelect={onSelectNode}
                onDragStartNode={() => setExpanded(false)}
                onContextMenu={onNodeContextMenu}
              />
            ))
          ) : (
            <div className="px-7 py-1.5 text-micro text-oxlyc-ink-30">{t('libraries.sidebar.emptyGroup')}</div>
          )}
        </div>
      ) : null}
    </div>
  )
}
