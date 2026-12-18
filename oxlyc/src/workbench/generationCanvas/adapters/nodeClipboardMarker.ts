// Node data stays in the active canvas. An opaque marker replaces any older
// system image, and lets the next external copy take precedence on Ctrl+V.
const format = 'application/x-dopi-canvas-nodes'
let currentMarker: string | undefined

export function markCanvasNodeCopy(): void {
  currentMarker = undefined
  if (typeof document === 'undefined' || !document.execCommand) return
  const write = (event: ClipboardEvent) => {
    if (!event.clipboardData) return
    const token = crypto.randomUUID()
    event.clipboardData.setData(format, token)
    event.preventDefault()
    event.stopImmediatePropagation()
    currentMarker = token
  }
  // The synchronous copy event supports a custom format on Electron without
  // clipboard-read permission, including when the gesture was a menu click.
  document.addEventListener('copy', write, true)
  try {
    document.execCommand('copy')
  } catch {
    // In-app paste and clients without a system clipboard still use the snapshot.
  } finally {
    document.removeEventListener('copy', write, true)
  }
}

export function canvasPasteSource(data: DataTransfer | null): 'nodes' | 'external' | 'expired' {
  const marker = data?.getData(format)
  if (marker) return marker === currentMarker ? 'nodes' : 'expired'
  return data && (data.types.length || data.files.length) ? 'external' : 'nodes'
}
