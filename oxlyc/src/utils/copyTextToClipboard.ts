// React portals can live in another native window. Only the focused document
// can write to its clipboard, even when both windows share the React tree.
export async function copyTextToClipboard(text: string, ownerDocument?: Document): Promise<boolean> {
  try {
    const clipboard = (ownerDocument ? ownerDocument.defaultView?.navigator : globalThis.navigator)?.clipboard
    if (clipboard?.writeText) {
      await clipboard.writeText(text)
      return true
    }
  } catch {
    // A browser may expose the API but reject this write. Try the copy event.
  }
  const doc = ownerDocument ?? globalThis.document
  if (!doc?.execCommand) return false

  // In a modal, moving focus to a temporary field outside the dialog fails.
  // Write the full text during the synchronous copy event without touching the selection.
  let handled = false
  const write = (event: ClipboardEvent) => {
    if (!event.clipboardData) return
    event.preventDefault()
    event.stopImmediatePropagation()
    event.clipboardData.setData('text/plain', text)
    handled = true
  }
  doc.addEventListener('copy', write, { capture: true })
  try {
    return doc.execCommand('copy') && handled
  } catch {
    return false
  } finally {
    doc.removeEventListener('copy', write, { capture: true })
  }
}
