import React from 'react'
import { getDesktopBridge } from '../../desktop/bridge'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { useWorkbenchStore } from '../workbenchStore'
import { deliverMusicToCanvas } from './musicCanvasDelivery'

export function useMusicCanvasBridge(projectId?: string | null): void {
  React.useEffect(() => {
    const bridge = getDesktopBridge()?.music
    if (!bridge) return
    let previous = ''
    const update = () => {
      const state = useProjectCanvasStore.getState()
      const canvas = state.canvases.find((entry) => entry.id === state.activeCanvasId)
      const target =
        projectId && state.projectId === projectId && canvas
          ? {
              projectId,
              canvasId: canvas.id,
              canvasName: canvas.name,
              categoryId: useWorkbenchStore.getState().activeCategoryId,
              colorScheme: document.documentElement.getAttribute('data-mantine-color-scheme') === 'dark' ? 'dark' as const : 'light' as const,
            }
          : null
      const serialized = JSON.stringify(target)
      if (serialized !== previous) {
        previous = serialized
        bridge.setTarget(target)
      }
    }
    const releaseProject = useProjectCanvasStore.subscribe(update)
    const releaseWorkbench = useWorkbenchStore.subscribe(update)
    const themeObserver = new MutationObserver(update)
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-mantine-color-scheme'] })
    const releaseDelivery = bridge.onDelivery(({ requestId, delivery }) => {
      try {
        deliverMusicToCanvas(delivery)
        bridge.acknowledge(requestId)
      } catch (error) {
        bridge.acknowledge(requestId, error instanceof Error ? error.message : '画布导入失败')
      }
    })
    window.addEventListener('focus', update)
    update()
    return () => {
      releaseProject()
      releaseWorkbench()
      themeObserver.disconnect()
      releaseDelivery()
      window.removeEventListener('focus', update)
      bridge.setTarget(null)
    }
  }, [projectId])
}
