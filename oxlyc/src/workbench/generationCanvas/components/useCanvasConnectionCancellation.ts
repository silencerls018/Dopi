import React from 'react'

type Options = {
  pendingConnectionSourceId: string
  connectionMenuOpen?: boolean
  cancelConnection: () => void
  closeConnectionMenu?: () => void
}

/** Cancel consumes the entire secondary click, before canvas pan/context menus can claim it. */
export function useCanvasConnectionCancellation(options: Options): void {
  const latest = React.useRef(options)
  latest.current = options
  React.useEffect(() => {
    let suppressContextMenu = false
    const active = () => Boolean(latest.current.pendingConnectionSourceId || latest.current.connectionMenuOpen)
    const consume = (event: Event) => { event.preventDefault(); event.stopImmediatePropagation() }
    const dismiss = () => {
      const current = latest.current
      latest.current = { ...current, pendingConnectionSourceId: '', connectionMenuOpen: false }
      current.cancelConnection()
      current.closeConnectionMenu?.()
    }
    const pointerDown = (event: PointerEvent) => {
      if (event.button !== 2) return
      // A new click with no connection is a normal context-menu gesture again.
      suppressContextMenu = active()
      if (!suppressContextMenu) return
      dismiss()
      consume(event)
    }
    const mouseDown = (event: MouseEvent) => {
      if (event.button !== 2) return
      // Pressing right while left remains held emits mousedown, not a second pointerdown.
      if (active()) { suppressContextMenu = true; dismiss() }
      if (suppressContextMenu) consume(event)
    }
    const pointerMove = (event: PointerEvent) => {
      if ((event.buttons & 2) === 0 || !active()) return
      suppressContextMenu = true
      dismiss()
      consume(event)
    }
    const contextMenu = (event: MouseEvent) => {
      if (active()) { suppressContextMenu = true; dismiss() }
      if (!suppressContextMenu) return
      suppressContextMenu = false
      consume(event)
    }
    const keyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !active()) return
      dismiss()
      consume(event)
    }
    window.addEventListener('pointerdown', pointerDown, true)
    window.addEventListener('mousedown', mouseDown, true)
    window.addEventListener('pointermove', pointerMove, true)
    window.addEventListener('contextmenu', contextMenu, true)
    window.addEventListener('keydown', keyDown, true)
    return () => {
      window.removeEventListener('pointerdown', pointerDown, true)
      window.removeEventListener('mousedown', mouseDown, true)
      window.removeEventListener('pointermove', pointerMove, true)
      window.removeEventListener('contextmenu', contextMenu, true)
      window.removeEventListener('keydown', keyDown, true)
    }
  }, [])
}
