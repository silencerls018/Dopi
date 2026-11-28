/** Keep fullscreen exit separate from dismissing the prompt dialog. */
export function bindPromptPreviewEscape(doc: Document, target: Window, close: () => void): () => void {
  let wasFullscreen = Boolean(doc.fullscreenElement)
  let exitedAt = -Infinity
  const changed = () => {
    const active = Boolean(doc.fullscreenElement)
    if (wasFullscreen && !active) exitedAt = Date.now()
    wasFullscreen = active
  }
  const keydown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopImmediatePropagation()
    if (event.repeat) return
    if (doc.fullscreenElement) {
      void doc.exitFullscreen().catch(() => {})
      return
    }
    // Chromium may dispatch fullscreenchange before the same Escape keydown.
    if (Date.now() - exitedAt < 300) return
    close()
  }
  doc.addEventListener('fullscreenchange', changed)
  target.addEventListener('keydown', keydown, { capture: true })
  return () => {
    doc.removeEventListener('fullscreenchange', changed)
    target.removeEventListener('keydown', keydown, { capture: true })
  }
}
