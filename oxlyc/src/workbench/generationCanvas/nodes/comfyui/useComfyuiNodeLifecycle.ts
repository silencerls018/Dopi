import { useEffect } from 'react'
import { getDesktopBridge } from '../../../../desktop/bridge'
import { useProjectCanvasStore } from '../../../project/projectCanvasStore'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'

// Observe the full canvas store, not mounted cards: viewport culling is not deletion.
export function useComfyuiNodeLifecycle(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return
    const bridge = getDesktopBridge()?.comfyuiWorkflow
    if (!bridge) return
    const context = () => {
      const { projectId, activeCanvasId: canvasId } = useProjectCanvasStore.getState()
      return { projectId, canvasId }
    }
    let previous = context()
    return useGenerationCanvasStore.subscribe((next, before) => {
      const current = context(), same = current.projectId === previous.projectId && current.canvasId === previous.canvasId
      previous = current
      if (!same || !next.isReady || !before.isReady || next.nodes === before.nodes || next.nodes.length >= before.nodes.length) return
      const remaining = new Set(next.nodes.map(node => node.id))
      for (const node of before.nodes) if (node.kind === 'comfyui' && !remaining.has(node.id)) {
        void bridge.detach({ ...current, nodeId: node.id }).catch(error => console.warn('[ComfyUI page release]', error))
      }
    })
  }, [enabled])
}
