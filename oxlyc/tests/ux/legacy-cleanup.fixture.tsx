import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import '../../src/i18n'
import '../../src/theme/oxlyc-tokens.css'
import '../../src/workbench/workbench.css'
import '../../src/workbench/workbench-ai.css'
import '../../src/workbench/generationCanvas/styles/generationCanvas.css'
import GenerationCanvas from '../../src/workbench/generationCanvas/components/GenerationCanvas'
import CanvasAssistantPanel from '../../src/workbench/generationCanvas/components/CanvasAssistantPanel'
import { useGenerationCanvasStore } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { useProjectCanvasStore } from '../../src/workbench/project/projectCanvasStore'
import { useWorkbenchStore } from '../../src/workbench/workbenchStore'

// Local synthetic media; the fixture never opens desktop projects or sends AI requests.
const bytes = new Uint8Array(44 + 8000 * 2)
const data = new DataView(bytes.buffer)
const word = (offset: number, text: string) => [...text].forEach((char, index) => { bytes[offset + index] = char.charCodeAt(0) })
word(0, 'RIFF'); data.setUint32(4, bytes.length - 8, true); word(8, 'WAVE'); word(12, 'fmt ')
data.setUint32(16, 16, true); data.setUint16(20, 1, true); data.setUint16(22, 1, true)
data.setUint32(24, 8000, true); data.setUint32(28, 16000, true); data.setUint16(32, 2, true); data.setUint16(34, 16, true)
word(36, 'data'); data.setUint32(40, 16000, true)
const url = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }))
useWorkbenchStore.setState({ activeCategoryId: 'shots', categoryViewports: { shots: { zoom: 1, offset: { x: 0, y: 0 } } } })
useProjectCanvasStore.setState({ projectId: 'cleanup-fixture', activeCanvasId: 'one', canvases: [] })
useGenerationCanvasStore.setState({ generationAiCollapsed: false })
useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [{ id: 'audio', kind: 'audio', title: '验收声音', categoryId: 'shots',
  position: { x: 140, y: 230 }, size: { width: 420, height: 80 }, meta: { durationSec: 1, audioKind: 'bgm' },
  result: { id: 'audio-result', type: 'audio', url, createdAt: 1, taskId: 'local-fixture' } }], edges: [], groups: [] })

createRoot(document.getElementById('root')!).render(<MantineProvider><div className="workbench-shell" style={{ height: '100vh', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 340px' }}>
  <GenerationCanvas />
  <CanvasAssistantPanel />
</div></MantineProvider>)
