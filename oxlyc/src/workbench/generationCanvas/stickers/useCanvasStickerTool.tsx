import React from 'react'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { useWorkbenchStore } from '../../workbenchStore'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { CanvasStickerPicker } from './CanvasStickerPicker'
import { stickerCursor, type StickerKind } from './stickerCatalog'
import { stickerPoint } from './stickerModel'
import { stampNode } from './stickerActions'

export function useCanvasStickerTool({ stageRef, categoryId, disabled }: {
  stageRef: React.RefObject<HTMLDivElement | null>; categoryId: string; disabled: boolean
}) {
  const [active, setActive] = React.useState<StickerKind | null>(null)
  const [open, setOpen] = React.useState(false)
  const activeRef = React.useRef<StickerKind | null>(null)
  const rootRef = React.useRef<HTMLDivElement>(null)
  const consumedPointer = React.useRef<number | null>(null)
  const suppressClick = React.useRef(false)
  const suppressContextMenu = React.useRef(false)
  const projectId = useProjectCanvasStore(state => state.projectId)
  const canvasId = useProjectCanvasStore(state => state.activeCanvasId)
  const workspaceMode = useWorkbenchStore(state => state.workspaceMode)
  const cancel = React.useCallback(() => {
    activeRef.current = null
    setActive(null); setOpen(false)
    if (stageRef.current) {
      delete stageRef.current.dataset.stickerMode
      stageRef.current.style.removeProperty('--canvas-sticker-cursor')
    }
  }, [stageRef])
  React.useEffect(() => { cancel() }, [cancel, categoryId, disabled, projectId, canvasId, workspaceMode])
  React.useEffect(() => {
    if (!active && !open) return
    const keyDown = (event: KeyboardEvent) => {
      // The explicit background-view controls own their keyboard interaction.
      if (event.target instanceof Element && event.target.closest('[data-end-time-interaction="true"]')) return
      if (event.key === 'Escape') {
        event.preventDefault(); event.stopImmediatePropagation(); cancel()
        rootRef.current?.querySelector<HTMLButtonElement>('[data-canvas-sticker-toggle]')?.focus()
      } else if (activeRef.current && ['Delete', 'Backspace'].includes(event.key)
        && !(event.target instanceof Element && event.target.closest('input,textarea,[contenteditable="true"]'))) {
        // A previous node selection must not get deleted while the stamp tool owns the cursor.
        event.preventDefault(); event.stopImmediatePropagation()
      }
    }
    const outside = (event: PointerEvent) => {
      const target = event.target as Node
      if (rootRef.current?.contains(target)) return
      setOpen(false)
      if (!stageRef.current?.contains(target)) cancel()
    }
    const visibility = () => { if (document.hidden) cancel() }
    window.addEventListener('keydown', keyDown, true)
    window.addEventListener('blur', cancel)
    document.addEventListener('visibilitychange', visibility)
    document.addEventListener('pointerdown', outside, true)
    return () => {
      window.removeEventListener('keydown', keyDown, true)
      window.removeEventListener('blur', cancel)
      document.removeEventListener('visibilitychange', visibility)
      document.removeEventListener('pointerdown', outside, true)
    }
  }, [active, open, cancel, stageRef])
  React.useEffect(() => () => {
    const stage = stageRef.current
    if (stage) { delete stage.dataset.stickerMode; stage.style.removeProperty('--canvas-sticker-cursor') }
  }, [stageRef])
  const choose = (kind: StickerKind) => {
    if (disabled) return
    activeRef.current = kind; setActive(kind); setOpen(false)
    useGenerationCanvasStore.getState().cancelConnection()
    if (stageRef.current) {
      stageRef.current.dataset.stickerMode = 'true'
      stageRef.current.style.setProperty('--canvas-sticker-cursor', stickerCursor(kind))
    }
  }
  const onPointerDownCapture = (event: React.PointerEvent<HTMLDivElement>): boolean => {
    suppressClick.current = false
    suppressContextMenu.current = false
    const kind = activeRef.current
    if (!kind || disabled) return false
    if (event.button === 2) {
      // Own the entire exit gesture, including the contextmenu emitted after pointer-up.
      event.preventDefault(); event.stopPropagation()
      consumedPointer.current = event.pointerId
      suppressClick.current = true; suppressContextMenu.current = true
      cancel()
      return true
    }
    // Middle-button pan remains available while the primary button stamps.
    if (event.button !== 0) return false
    event.preventDefault(); event.stopPropagation()
    consumedPointer.current = event.pointerId; suppressClick.current = true
    const element = event.target instanceof Element ? event.target : null
    const nodeElement = element?.closest<HTMLElement>('.generation-canvas-v2-node[data-node-id]')
    if (!nodeElement || !stageRef.current?.contains(nodeElement)) return true
    // Independent editors/popovers attached to a node are not its stampable surface.
    if (element?.closest('[role="dialog"], [role="menu"], .node-inline-composer')) return true
    const rect = nodeElement.getBoundingClientRect()
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) return true
    stampNode(nodeElement.dataset.nodeId!, kind, stickerPoint(event.clientX, event.clientY, rect))
    return true
  }
  const onPointerUpCapture = (event: React.PointerEvent<HTMLDivElement>) => {
    if (consumedPointer.current !== event.pointerId) return
    consumedPointer.current = null; event.preventDefault(); event.stopPropagation()
  }
  const onClickCapture = (event: React.MouseEvent<HTMLDivElement>) => {
    if (activeRef.current || suppressClick.current) { event.preventDefault(); event.stopPropagation() }
  }
  const onContextMenuCapture = (event: React.MouseEvent<HTMLDivElement>): boolean => {
    if (!activeRef.current && !suppressContextMenu.current) return false
    event.preventDefault(); event.stopPropagation()
    suppressContextMenu.current = false
    cancel()
    return true
  }
  return {
    onPointerDownCapture, onPointerUpCapture, onClickCapture, onContextMenuCapture,
    toolbar: <CanvasStickerPicker active={active} open={open} rootRef={rootRef} onChoose={choose}
      onToggle={() => { if (active || open) cancel(); else setOpen(true) }} onClose={cancel} />,
  }
}
