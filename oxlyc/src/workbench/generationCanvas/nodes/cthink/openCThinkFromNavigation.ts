import React from 'react'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { useProjectCanvasStore } from '../../../project/projectCanvasStore'
import { useWorkbenchStore } from '../../../workbenchStore'
import { currentCThinkNodeId, openCThinkWindow } from './useCThinkWindow'

export async function openCThinkFromNavigation() {
  const projectId = useProjectCanvasStore.getState().projectId
  if (!projectId) throw new Error('请先打开一个项目，再使用 C-Think AI')
  const { CThinkStudioSession } = await import('./CThinkNodeBody')
  if (useProjectCanvasStore.getState().projectId !== projectId) return
  const store = useGenerationCanvasStore.getState()
  const existing =
    store.nodes.find((node) => node.id === currentCThinkNodeId()) ||
    store.nodes.find((node) => node.kind === 'cthink' && store.selectedNodeIds.includes(node.id)) ||
    store.nodes.find((node) => node.kind === 'cthink')
  const zoom = store.canvasZoom || 1
  const node =
    existing ||
    store.addNode({
      kind: 'cthink',
      title: 'C-Think AI',
      categoryId: useWorkbenchStore.getState().activeCategoryId,
      position: { x: (120 - store.canvasOffset.x) / zoom, y: (120 - store.canvasOffset.y) / zoom },
      select: false,
    })
  openCThinkWindow(node.id, (host, onClose) =>
    React.createElement(CThinkStudioSession, { nodeId: node.id, host, onClose }),
  )
}
