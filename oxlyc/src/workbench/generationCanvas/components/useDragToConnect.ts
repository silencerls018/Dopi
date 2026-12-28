// 拖拽连线：连线进行中跟踪指针、画预览线、抬起时命中目标节点即连边（从 GenerationCanvas 抽出，R9/R12）。
// pointermove 高频 → rAF 节流，预览线每帧最多更新一次（避免大图连线掉帧，B3）。
import React from 'react'
import { canCompleteNodeConnection, completeNodeConnection } from '../nodes/completeNodeConnection'
import type { ConnectionAnchorSide } from '../store/canvasStoreTypes'
import { shouldFinishCanvasConnection } from './canvasPointerGestureModel'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { dropCanvasConnectionOnChat } from './canvasChatConnectionTarget'
import { createPetHandoff } from './pet/petHandoff'

type Offset = { x: number; y: number }

export type CanvasConnectionEmptyDrop = {
  sourceNodeId: string
  sourceSide: ConnectionAnchorSide
  stagePoint: Offset
  canvasPoint: Offset
  clientPoint: Offset
}

function findConnectionTargetNodeId(clientX: number, clientY: number, sourceNodeId: string): string | null {
  const hitStack = document.elementsFromPoint(clientX, clientY)
  let sourceHit = false
  for (const hit of hitStack) {
    const nodeId = hit.closest<HTMLElement>('[data-node-id]')?.dataset.nodeId
    if (!nodeId) continue
    if (nodeId !== sourceNodeId) return nodeId
    sourceHit = true
  }
  return sourceHit ? sourceNodeId : null
}

/**
 * 松手处落在哪个组框上（组内空白区）。**优先级低于节点**：落在组内某个节点上仍是连那个节点，
 * 只有落在组框空白处才算「连到整组」。
 *
 * 必须在这里判，不能只靠 GroupFrame 的 onClick：拖着线松手走的是 pointerup，
 * 压根不产生 click —— 只挂 click 的话「拖到组上松手」这个最自然的手势会掉进「空白处新建节点」菜单。
 */
function findConnectionTargetGroupId(clientX: number, clientY: number): string | null {
  for (const hit of document.elementsFromPoint(clientX, clientY)) {
    const groupId = hit.closest<HTMLElement>('[data-group-id]')?.dataset.groupId
    if (groupId) return groupId
  }
  return null
}

type UseDragToConnectArgs = {
  readOnly: boolean
  pendingConnectionSourceId: string
  pendingConnectionSourceSide: ConnectionAnchorSide
  stageRef: React.RefObject<HTMLDivElement | null>
  offsetRef: React.MutableRefObject<Offset>
  zoomRef: React.MutableRefObject<number>
  cancelConnection: () => void
  /** 松手落在组框空白处 → 连到整组（组内每个成员各一根边）。 */
  onDropOnGroup?: (groupId: string) => void
  onDropOnEmpty?: (input: CanvasConnectionEmptyDrop) => void
}

export function useDragToConnect({
  readOnly,
  pendingConnectionSourceId,
  pendingConnectionSourceSide,
  stageRef,
  offsetRef,
  zoomRef,
  cancelConnection,
  onDropOnGroup,
  onDropOnEmpty,
}: UseDragToConnectArgs): { pendingCursorPos: Offset | null; hoveredConnectionTargetId: string | null } {
  const [pendingCursorPos, setPendingCursorPos] = React.useState<Offset | null>(null)
  const [hoveredConnectionTargetId, setHoveredConnectionTargetId] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (readOnly) return undefined
    if (!pendingConnectionSourceId) {
      setPendingCursorPos(null)
      setHoveredConnectionTargetId(null)
      return undefined
    }
    const stage = stageRef.current
    const { selectedNodeIds } = useGenerationCanvasStore.getState()
    // A selection handle represents a whole batch. Never pin just its first
    // member. Either port of an individual card can hand that card to Ranran.
    const batch = selectedNodeIds.length > 1 && selectedNodeIds.includes(pendingConnectionSourceId)
    const handoff = stage && !batch ? createPetHandoff(stage, pendingConnectionSourceId, pendingConnectionSourceSide) : undefined
    let frame: number | null = null
    let pointer: Pick<PointerEvent, 'clientX' | 'clientY'>
    const clearHover = () => {
      if (frame !== null) window.cancelAnimationFrame(frame)
      frame = null
      handoff?.cancel()
      setHoveredConnectionTargetId(null)
    }
    const handleMove = (event: PointerEvent) => {
      pointer = event
      if (frame !== null) return
      frame = window.requestAnimationFrame(() => {
        frame = null
        if (!stageRef.current) return
        const rect = stageRef.current.getBoundingClientRect()
        const o = offsetRef.current
        const z = zoomRef.current
        const { clientX, clientY } = pointer
        // The ribbon takes over the preview all the way to the hair clip.
        const overPet = handoff?.move(pointer)
        setPendingCursorPos(overPet ? null : { x: (clientX - rect.left - o.x) / z, y: (clientY - rect.top - o.y) / z })
        const candidate = overPet ? null : findConnectionTargetNodeId(clientX, clientY, pendingConnectionSourceId)
        const supported = candidate && canCompleteNodeConnection(candidate) ? candidate : null
        setHoveredConnectionTargetId((current) => current === supported ? current : supported)
      })
    }
    const handleUp = (event: PointerEvent) => {
      // A right-button chord may cancel before React has removed this document listener.
      const state = useGenerationCanvasStore.getState()
      if (state.pendingConnectionSourceId !== pendingConnectionSourceId) return
      if (!shouldFinishCanvasConnection(event.button, event.defaultPrevented)) return
      // Resolve the release point even when the last move hasn't painted yet.
      // The handoff opens a local draft and must never create a graph edge.
      if (dropCanvasConnectionOnChat(event.clientX, event.clientY, pendingConnectionSourceId, pendingConnectionSourceSide) ||
          (handoff && state.nodes.some(node => node.id === pendingConnectionSourceId) && handoff.drop(event))) {
        clearHover()
        cancelConnection()
        setPendingCursorPos(null)
        return
      }
      // 命中用**真实渲染的节点 DOM**（松手处完整元素栈），不再用名义尺寸算 AABB——
      // 节点真实渲染高（resolvePreviewHeight：生成后按图比例、卡片类固定高）常比名义尺寸高，
      // 旧 AABB 命中盒比可见卡矮 → 松手落在卡片可见下半区时 find 落空、静默取消（「线连不上」R1）。
      // elementsFromPoint 会穿过节点上的浮层/工具条/透明交互层，找到下方第一张非源节点卡；
      // 用户只要把线拉到可落节点的任意可见区域即可，不必精确命中连接点。
      const targetId = findConnectionTargetNodeId(event.clientX, event.clientY, pendingConnectionSourceId)
      // 组框空白处松手 = 连到整组。必须在「空白处新建节点」之前判，否则组内空白会被当成画布空白。
      const targetGroupId = targetId ? null : findConnectionTargetGroupId(event.clientX, event.clientY)
      if (targetId === pendingConnectionSourceId) {
        cancelConnection()
      } else if (targetId) {
        completeNodeConnection(targetId)
      } else if (targetGroupId && onDropOnGroup) {
        onDropOnGroup(targetGroupId)
      } else {
        if (!stageRef.current || !onDropOnEmpty) {
          cancelConnection()
        } else {
          const rect = stageRef.current.getBoundingClientRect()
          const o = offsetRef.current
          const z = zoomRef.current
          const stagePoint = { x: event.clientX - rect.left, y: event.clientY - rect.top }
          onDropOnEmpty({
            sourceNodeId: pendingConnectionSourceId,
            sourceSide: pendingConnectionSourceSide,
            stagePoint,
            canvasPoint: { x: (stagePoint.x - o.x) / z, y: (stagePoint.y - o.y) / z },
            clientPoint: { x: event.clientX, y: event.clientY },
          })
        }
      }
      setPendingCursorPos(null)
      clearHover()
    }
    const handleCancel = () => cancelConnection()
    const handleKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') cancelConnection() }
    document.addEventListener('pointercancel', handleCancel)
    window.addEventListener('blur', handleCancel)
    document.addEventListener('keydown', handleKeyDown)
    document.addEventListener('pointermove', handleMove)
    document.addEventListener('pointerup', handleUp)
    return () => {
      document.removeEventListener('pointercancel', handleCancel)
      window.removeEventListener('blur', handleCancel)
      document.removeEventListener('keydown', handleKeyDown)
      document.removeEventListener('pointermove', handleMove)
      document.removeEventListener('pointerup', handleUp)
      clearHover()
    }
  }, [pendingConnectionSourceId, pendingConnectionSourceSide, cancelConnection, onDropOnGroup, onDropOnEmpty, readOnly, offsetRef, stageRef, zoomRef])

  return { pendingCursorPos, hoveredConnectionTargetId }
}
