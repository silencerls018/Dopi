/**
 * GroupFrame — 画布上每个 group 的视觉包围框 + 拖动 handle。
 *
 * E.2C-30 抽离自 GenerationCanvas.tsx 内联实现（spec §6/Task E.2-8 要求）。
 * 单一职责：根据 groupBoxes 数据渲染 group 边框、标签、可拖动表面。
 * 不依赖 store；所有数据由调用方传入，便于将来虚拟化或换 dnd 后端。
 */
import React from 'react'
import { IconChevronDown, IconChevronUp } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import type { CanvasViewportSource } from './canvasViewportCommitter'
import type { NodeGroup } from '../model/generationCanvasTypes'
import type { ConnectionAnchorSide } from '../store/canvasStoreTypes'

export type CanvasGroupBox = {
  group: NodeGroup
  left: number
  top: number
  width: number
  height: number
  memberCount: number
  depth: number
  hasChildren: boolean
}

export type GroupFrameProps = {
  box: CanvasGroupBox
  selectionCovered?: boolean
  onPointerDown: (event: React.PointerEvent<HTMLDivElement>, groupId: string) => void
  onToggleCollapsed: (groupId: string, collapsed: boolean) => void
  /**
   * 有线待连时，组框变成可落点：落下 = 给组内每个成员各连一根（见 store.connectToGroup）。
   * 此时**不能**再走拖动 handle，否则一拖就把组挪走了。
   */
  pendingConnection?: boolean
  pendingConnectionSide?: ConnectionAnchorSide
  onConnectToGroup?: (groupId: string) => void
}

// 这里**刻意不放「整组运行」按钮**（2026-08-02 加过又删）：点组框本来就会选中全部成员
// （useCanvasSelectionDrag.handleGroupFramePointerDown），选择浮条随即显示「生成 N 个」——
// 整组运行早就有了。在标签上再放一个 ▶ 等于同屏两个一模一样的动作（实测两者相距约 600px 同时可见），
// 是并行版（违 P1）。要改整组运行的行为，改选择浮条那一条路径。

export default function GroupFrame({
  box,
  selectionCovered,
  onPointerDown,
  onToggleCollapsed,
  pendingConnection,
  pendingConnectionSide,
  onConnectToGroup,
}: GroupFrameProps): JSX.Element {
  const { t } = useTranslation()
  const palette = ['#aaa6eb', '#87b6ae', '#c4a886', '#ad9dc4', '#8faac8', '#c59cae']
  const colorIndex = Array.from(box.group.id).reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) >>> 0, 0) % palette.length
  const groupColor = box.group.color || palette[colorIndex]
  const collapsed = Boolean(box.group.collapsed)
  // 场次大组只是视觉/拖动容器；真实连线仍只落到资产叶组，避免父子成员重复物化边。
  const connectable = Boolean(pendingConnection && onConnectToGroup && box.memberCount > 0 && !box.hasChildren)
  const groupIsSource = connectable && pendingConnectionSide === 'left'
  const connectionLabel = groupIsSource
    ? t('generationCommon.canvas.group.connectFromHere', { name: box.group.name, count: box.memberCount })
    : t('generationCommon.canvas.group.connectHere', { name: box.group.name, count: box.memberCount })
  return (
    <div
      className="generation-canvas-v2__group-box"
      style={{
        '--canvas-group-color': groupColor,
        left: box.left,
        top: box.top,
        width: box.width,
        height: box.height,
      } as React.CSSProperties}
      role="button"
      tabIndex={0}
      // 拖线松手时 useDragToConnect 靠这个属性在元素栈里认出组框（与 data-node-id 同一套命中法）。
      data-group-id={box.group.id}
      data-group-depth={box.depth}
      data-collapsed={collapsed}
      data-connectable={connectable}
      data-selection-covered={Boolean(selectionCovered)}
      aria-label={
        connectable
          ? connectionLabel
          : t('generationCommon.canvas.group.dragNamed', { name: box.group.name })
      }
      title={
        connectable
          ? connectionLabel
          : t('generationCommon.canvas.group.drag')
      }
      onPointerDown={(event) => {
        // 有线待连时组框是落点不是把手：照常走拖动会把整组拽走(用户以为在连线)。
        if (connectable) {
          event.preventDefault()
          event.stopPropagation()
          return
        }
        onPointerDown(event, box.group.id)
      }}
      onKeyDown={event => {
        if (event.target !== event.currentTarget || !['Enter', ' '].includes(event.key)) return
        event.preventDefault()
        if (connectable) onConnectToGroup?.(box.group.id)
        else onToggleCollapsed(box.group.id, !collapsed)
      }}
      onClick={(event) => {
        if (!connectable) return
        event.stopPropagation()
        onConnectToGroup?.(box.group.id)
      }}
    >
      <div
        className="generation-canvas-v2__group-box-label"
      >
        <span className="generation-canvas-v2__group-color" aria-hidden="true" />
        <button
          type="button"
          className="generation-canvas-v2__group-toggle"
          aria-expanded={!collapsed}
          aria-label={collapsed
            ? t('generationCommon.canvas.group.expand', { name: box.group.name })
            : t('generationCommon.canvas.group.collapse', { name: box.group.name })}
          title={collapsed
            ? t('generationCommon.canvas.group.expand', { name: box.group.name })
            : t('generationCommon.canvas.group.collapse', { name: box.group.name })}
          onPointerDown={(event) => {
            event.stopPropagation()
          }}
          onPointerUp={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.preventDefault()
            event.stopPropagation()
            onToggleCollapsed(box.group.id, !collapsed)
          }}
        >
          {collapsed ? <IconChevronUp size={18} stroke={2} /> : <IconChevronDown size={18} stroke={2} />}
        </button>
        <span className="generation-canvas-v2__group-name">{box.group.name}</span>
        <span className="generation-canvas-v2__group-count">
          {box.memberCount}
        </span>
      </div>
    </div>
  )
}

export type GroupFrameListProps = {
  boxes: readonly CanvasGroupBox[]
  viewport?: CanvasViewportSource
  selectionCoveredGroups?: ReadonlySet<string>
  onPointerDown: (event: React.PointerEvent<HTMLDivElement>, groupId: string) => void
  onToggleCollapsed: (groupId: string, collapsed: boolean) => void
  pendingConnection?: boolean
  pendingConnectionSide?: ConnectionAnchorSide
  onConnectToGroup?: (groupId: string) => void
}

export function GroupFrameList({
  boxes,
  viewport,
  selectionCoveredGroups,
  onPointerDown,
  onToggleCollapsed,
  pendingConnection,
  pendingConnectionSide,
  onConnectToGroup,
}: GroupFrameListProps): JSX.Element {
  const layer = React.useRef<HTMLDivElement>(null)
  React.useLayoutEffect(() => {
    if (!viewport) return
    const update = () => layer.current?.style.setProperty('--group-visibility-scale', String(Math.max(1, 1 / viewport.read().zoom)))
    update()
    return viewport.subscribe(update)
  }, [viewport])
  return (
    <div ref={layer} className="generation-canvas-v2__group-boxes pointer-events-none absolute inset-0 z-0">
      {boxes.map((box) => (
        <GroupFrame
          key={box.group.id}
          box={box}
          selectionCovered={selectionCoveredGroups?.has(box.group.id)}
          onPointerDown={onPointerDown}
          onToggleCollapsed={onToggleCollapsed}
          pendingConnection={pendingConnection}
          pendingConnectionSide={pendingConnectionSide}
          onConnectToGroup={onConnectToGroup}
        />
      ))}
    </div>
  )
}
