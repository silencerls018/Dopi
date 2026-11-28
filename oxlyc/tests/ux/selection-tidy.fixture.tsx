import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import GenerationCanvas from '../../src/workbench/generationCanvas/components/GenerationCanvas'
import { useGenerationCanvasStore } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../../src/workbench/workbenchStore'
import { useSelectionTidyFeedback, clearSelectionTidyFeedback } from '../../src/workbench/generationCanvas/components/selectionTidyFeedback'
import type { GenerationCanvasNode, GenerationResultType } from '../../src/workbench/generationCanvas/model/generationCanvasTypes'
import '../../src/workbench/generationCanvas/styles/generationCanvas.css'

useWorkbenchStore.setState({ activeCategoryId: 'shots', categoryViewports: { shots: { zoom: 0.55, offset: { x: 60, y: 100 } } } })
const imageUrl = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#8cabe8"/><circle cx="220" cy="65" r="30" fill="#f0d0a0"/><path d="M0 200L100 70L230 200M110 200L230 105L320 200" fill="#485d91"/></svg>')}`
function load(count: number, mixed = false) {
  clearSelectionTidyFeedback()
  const nodes: GenerationCanvasNode[] = Array.from({ length: count }, (_, index) => {
    const type: GenerationResultType = mixed ? (['image', 'video', 'audio', 'text'] as const)[index % 4] : 'image'
    return { id: `tidy-${index}`, title: `${type} ${index + 1}`, kind: type === 'audio' || type === 'text' ? type : 'asset',
      categoryId: 'shots', position: { x: index % 5 * 370, y: Math.floor(index / 5) * 320 },
      size: { width: 320, height: type === 'image' ? 200 : 240 }, status: 'success',
      meta: { imageWidth: 320, imageHeight: 200, imageAspectRatio: 1.6, previewHeight: 200, createdAt: index + 1 },
      result: { id: `result-${index}`, type, createdAt: index + 1, ...(type === 'image' ? { url: imageUrl } : type === 'text' ? { text: `Text ${index + 1}` } : {}) },
    }
  })
  nodes.push({ id: 'unselected', kind: 'text', title: 'Untouched', categoryId: 'shots', position: { x: 5000, y: 5000 }, size: { width: 320, height: 200 }, prompt: 'Do not move' })
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes, edges: [], groups: [], selectedNodeIds: nodes.slice(0, count).map(node => node.id) })
  useGenerationCanvasStore.getState().selectNodes(nodes.slice(0, count).map(node => node.id))
}
Object.assign(window, { selectionTidyTest: { load, store: useGenerationCanvasStore, feedback: useSelectionTidyFeedback } })
load(3)
createRoot(document.getElementById('root')!).render(<MantineProvider><div style={{ height: '100vh', width: '100vw' }}><GenerationCanvas /></div></MantineProvider>)
