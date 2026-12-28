import React from 'react'
import { isExternalFileDrag } from '../assets/mediaDropHandlers'
import { useProjectCanvasStore } from '../project/projectCanvasStore'

/** File drags suppress normal pointer hover. Preview the library without changing the rail selection or pin. */
export function useAssetLibraryDragPreview(projectId: string | null) {
  const [previewProject, setPreviewProject] = React.useState<string | null>(null)
  const active = Boolean(projectId && projectId === previewProject)
  const timer = React.useRef<number>(undefined)
  const cancelClose = () => window.clearTimeout(timer.current)
  const close = () => {
    cancelClose()
    setPreviewProject(null)
  }
  const scheduleClose = () => {
    cancelClose()
    timer.current = window.setTimeout(close, 180)
  }
  React.useEffect(() => {
    setPreviewProject(null)
    return () => window.clearTimeout(timer.current)
  }, [projectId])

  function preview(event: React.DragEvent<HTMLButtonElement>) {
    if (!projectId || !isExternalFileDrag(event.dataTransfer)) return
    if (projectId !== useProjectCanvasStore.getState().projectId) return
    event.preventDefault()
    // The icon opens the target. Only the actual library panel accepts files.
    event.dataTransfer.dropEffect = 'none'
    cancelClose()
    setPreviewProject(projectId)
  }
  return {
    active,
    button: { onDragEnter: preview, onDragOver: preview },
    sidebar: active ? {
      onDragOverCapture: cancelClose,
      onDragLeave(event: React.DragEvent<HTMLElement>) {
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
        // Chromium can omit relatedTarget when moving between the icon and the flyout.
        scheduleClose()
      },
      // The panel consumes the bubbling drop. Keep it mounted until its handler has read the files.
      onDropCapture: scheduleClose,
      onDragEnd: close,
    } : undefined,
  }
}
