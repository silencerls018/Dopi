import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { audioSample } from './fixtures/audioSample'
import '../../src/i18n'
import '../../src/theme/oxlyc-tokens.css'
import '../../src/workbench/generationCanvas/styles/generationCanvas.css'
import { PerformanceModeButton } from '../../src/media/PerformanceModeButton'
import { setCanvasPerformanceMode } from '../../src/media/canvasPerformanceStore'
import { CanvasOrbBoard } from '../../src/workbench/generationCanvas/components/orbNavigation/CanvasOrbBoard'
import { useGenerationCanvasStore } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { useProjectCanvasStore } from '../../src/workbench/project/projectCanvasStore'
import { announceSavedAudio } from '../../src/workbench/assets/audioSaveFeedback'

// Render the actual board and its wrappers. No desktop session or project files are involved.
const params = new URLSearchParams(location.search)
const library = params.has('library')
useProjectCanvasStore.setState({ projectId: 'audio-board-fixture', activeCanvasId: 'one', canvases: [] })
useGenerationCanvasStore.getState().restoreSnapshot({
  nodes: [
    { id: 'still', kind: 'image', title: '静帧', position: { x: 0, y: 0 },
      result: { id: 'still-result', type: 'image', url: '/image/still.png', createdAt: 1, model: 'fixture' } },
    { id: 'music', kind: 'audio', title: '星涌 · 钢琴小样', position: { x: 0, y: 240 },
      result: { id: 'music-result', type: 'audio', url: audioSample(0), createdAt: 3, model: 'fixture' } },
    { id: 'voice', kind: 'audio', title: '山谷回声 · 旁白', position: { x: 560, y: 240 },
      result: { id: 'voice-result', type: 'audio', url: audioSample(1), createdAt: 2, model: 'fixture' } },
  ],
  edges: [], groups: [],
})
if (params.has('performance')) void setCanvasPerformanceMode(true)
if (params.has('arrivals')) {
  for (const node of useGenerationCanvasStore.getState().nodes) {
    if (node.kind !== 'audio') continue
    announceSavedAudio({ action: 'split', sourceNodeId: 'source', requestId: node.id,
      projectId: 'audio-board-fixture', url: node.result!.url! })
  }
}
createRoot(document.getElementById('root')!).render(
  <MantineProvider forceColorScheme={params.has('light') ? 'light' : 'dark'}>
    <PerformanceModeButton />
    <CanvasOrbBoard view={library ? 'assets' : 'generated'} audioLibrary={library} onBack={() => {}} />
  </MantineProvider>,
)
