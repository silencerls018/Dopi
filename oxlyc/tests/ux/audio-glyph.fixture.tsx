import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import GenerationCanvas from '../../src/workbench/generationCanvas/components/GenerationCanvas'
import { useGenerationCanvasStore } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../../src/workbench/workbenchStore'
import { setCanvasPerformanceMode } from '../../src/media/canvasPerformanceStore'
import type { DesktopBridge } from '../../src/desktop/bridge'
import '../../src/workbench/generationCanvas/styles/generationCanvas.css'

window.oxlycDesktop = {
  modelCatalog: { listVendors: () => [], listModels: () => [], listMappings: () => [], health: () => ({ ok: true, issues: [], byKind: [], counts: {} }) },
} as unknown as DesktopBridge

// Synthetic test sound: two audible frequencies with a silent final section.
const rate = 8000, seconds = 10, samples = rate * seconds
const bytes = new Uint8Array(44 + samples * 2)
const view = new DataView(bytes.buffer)
const word = (offset: number, value: string) => [...value].forEach((char, i) => bytes[offset + i] = char.charCodeAt(0))
word(0, 'RIFF'); view.setUint32(4, bytes.length - 8, true); word(8, 'WAVE'); word(12, 'fmt ')
view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true)
word(36, 'data'); view.setUint32(40, samples * 2, true)
for (let i = 0; i < samples; i++) view.setInt16(44 + i * 2, i < rate * 7 ? Math.sin(2 * Math.PI * (i < rate * 3 ? 180 : 1200) * i / rate) * 15000 : 0, true)
const url = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }))
useWorkbenchStore.setState({ activeCategoryId: 'shots', categoryViewports: { shots: { zoom: 1, offset: { x: 0, y: 0 } } } })
useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [{ id: 'music', kind: 'audio', renderKind: 'audio-strip', title: 'MIDNIGHT / 01', categoryId: 'shots',
  position: { x: 350, y: 180 }, size: { width: 420, height: 80 }, meta: { durationSec: seconds, audioKind: 'bgm' },
  result: { id: 'sound', type: 'audio', createdAt: 1, url } }], edges: [], groups: [] })
Object.assign(window, { audioTest: { performance: setCanvasPerformanceMode, store: useGenerationCanvasStore } })
createRoot(document.getElementById('root')!).render(<MantineProvider><GenerationCanvas /></MantineProvider>)
