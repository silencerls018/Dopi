import React from 'react'
import { NodeAddMenu } from '../CanvasToolbar'
import { useCanvasContextNodeMenu } from '../useCanvasContextNodeMenu'
import { useCanvasContextUpload } from '../useCanvasContextUpload'
import { categoryCreationKinds } from '../../model/categoryCreationPolicy'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'

/** The audio library uses the same blank-canvas menu and import path as its creation canvas. */
export function useAudioBoardCreation({ enabled, stageRef, zoomRef, offsetRef, clearSelection, onCreated }: {
  enabled: boolean
  stageRef: React.RefObject<HTMLDivElement>
  zoomRef: React.MutableRefObject<number>
  offsetRef: React.MutableRefObject<{ x: number; y: number }>
  clearSelection: () => void
  onCreated: () => void
}) {
  const context = useCanvasContextNodeMenu({ readOnly: !enabled, stageRef, zoomRef, offsetRef, clearSelection, pendingConnectionSourceId: null })
  const upload = useCanvasContextUpload('audio')
  const blankPointer = React.useRef<number | null>(null)
  const { contextNodeMenu: menu, setContextNodeMenu } = context
  React.useEffect(() => {
    if (!menu) return
    const root = stageRef.current?.querySelector<HTMLElement>('[data-audio-creation-menu]')
    root?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus()
    const close = () => setContextNodeMenu(null)
    const outside = (event: PointerEvent) => { if (!root?.contains(event.target as Node)) close() }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault(); event.stopPropagation(); close()
      stageRef.current?.focus({ preventScroll: true })
    }
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('keydown', escape, true)
    window.addEventListener('blur', close)
    return () => {
      window.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('keydown', escape, true)
      window.removeEventListener('blur', close)
    }
  }, [menu, setContextNodeMenu, stageRef])

  const create = () => {
    if (!enabled || !menu) return
    setContextNodeMenu(null)
    const node = useGenerationCanvasStore.getState().addNode({
      kind: 'audio', categoryId: 'audio', position: { x: menu.canvasX, y: menu.canvasY }, exactPosition: true, select: true,
    })
    onCreated()
    requestAnimationFrame(() => window.dispatchEvent(new CustomEvent('oxlyc-focus-generation-node', { detail: { nodeId: node.id } })))
  }
  return { ...context,
    prepareContextMenuPointerDown: (event: React.PointerEvent<HTMLDivElement>) => {
      blankPointer.current = event.pointerId
      return context.prepareContextMenuPointerDown(event)
    },
    finishContextMenuPointerUp: (event: React.PointerEvent<HTMLDivElement>, shouldSuppress: () => boolean) => {
      if (blankPointer.current !== event.pointerId) return
      blankPointer.current = null
      context.finishContextMenuPointerUp(event, event.button === 2 && shouldSuppress())
    },
    content: enabled ? <>
    <input ref={upload.inputRef} type="file" accept={upload.accept} multiple hidden onChange={upload.onChange} />
    {menu && <div data-audio-creation-menu>
      <NodeAddMenu className="generation-canvas-v2__context-node-menu z-[50]" style={{ left: menu.stageX, top: menu.stageY }}
        kinds={categoryCreationKinds('audio')} onAddNode={create}
        onUpload={() => { setContextNodeMenu(null); upload.open(menu) }}
        onPointerDown={event => event.stopPropagation()} onContextMenu={event => { event.preventDefault(); event.stopPropagation() }} />
    </div>}
  </> : null }
}
