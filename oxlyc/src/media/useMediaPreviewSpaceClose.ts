import React from 'react'

/** Space toggles enlarged media back to the canvas, without leaking into pan or controls. */
export function useMediaPreviewSpaceClose(onClose: () => void, enabled = true, host = window): void {
  React.useEffect(() => {
    if (!enabled) return
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.code !== 'Space' && event.key !== ' ') return
      if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
      const target = event.target
      if (target instanceof host.HTMLElement && (target.isContentEditable || target.closest('input, textarea, select'))) return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (!event.repeat) onClose()
    }
    host.addEventListener('keydown', handleKeyDown, true)
    return () => host.removeEventListener('keydown', handleKeyDown, true)
  }, [enabled, onClose, host])
}
