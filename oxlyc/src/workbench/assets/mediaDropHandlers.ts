import type { DragEvent } from 'react'
import { WORKSPACE_FILE_DRAG_MIME } from '../explorer/workspaceFileDrag'
import { ASSET_LIBRARY_DRAG_MIME } from './assetLibraryDrag'
import './mediaDrop.css'

function isReference(types: readonly string[]) {
  return types.includes(ASSET_LIBRARY_DRAG_MIME) || types.includes(WORKSPACE_FILE_DRAG_MIME)
}

export function isExternalFileDrag({ types, files }: DataTransfer) {
  return !isReference(types) && (types.includes('Files') || files.length > 0)
}

/** File drags expose types during dragover, but the actual files only during drop. */
export function mediaDropHandlers<T extends HTMLElement>(
  receive: (event: DragEvent<T>) => void,
  { acceptReferences = false, disabled = false } = {},
) {
  function claim(event: DragEvent<T>) {
    // Portals (previews and dialogs) can bubble React events to an unrelated surface.
    if (event.defaultPrevented || !event.currentTarget.contains(event.target as Node)) return false
    if (!isExternalFileDrag(event.dataTransfer) && !(acceptReferences && isReference(event.dataTransfer.types))) return false
    event.preventDefault()
    event.stopPropagation()
    return true
  }
  function over(event: DragEvent<T>) {
    if (!claim(event)) return
    event.dataTransfer.dropEffect = disabled ? 'none' : 'copy'
    event.currentTarget.toggleAttribute('data-media-drag-over', !disabled)
  }
  return {
    onDragEnter: over,
    onDragOver: over,
    onDragLeave(event: DragEvent<T>) {
      if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
      event.currentTarget.removeAttribute('data-media-drag-over')
    },
    onDrop(event: DragEvent<T>) {
      event.currentTarget.removeAttribute('data-media-drag-over')
      if (claim(event) && !disabled) receive(event)
    },
  }
}
