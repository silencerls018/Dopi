import React from 'react'
import { createRoot } from 'react-dom/client'
import '../../../src/theme/oxlyc-tokens.css'
import { CanvasCategoryNavigation } from '../../../src/workbench/generationCanvas/components/categoryNavigation/CanvasCategoryNavigation'
import { useProjectCanvasStore } from '../../../src/workbench/project/projectCanvasStore'
import { useGenerationCanvasStore } from '../../../src/workbench/generationCanvas/store/generationCanvasStore'
import '../../../src/i18n'

const fixture = { reveals: [] as unknown[], focused: '', nodes: () => useGenerationCanvasStore.getState().nodes }
Object.assign(window, { __orbFixture: fixture })
window.addEventListener('oxlyc-focus-generation-node', ((event: CustomEvent<{ nodeId: string }>) => { fixture.focused = event.detail.nodeId }) as EventListener)
function seedMedia() {
  const current = useGenerationCanvasStore.getState().nodes[0]
  useGenerationCanvasStore.setState({ nodes: [
    { ...current, history: [{ id: 'old', type: 'image', url: 'oxlyc-local://asset/orb-fixture/assets/old%20image.png', createdAt: 100 }] },
    { id: 'video', kind: 'video', title: '生成视频', position: { x: 0, y: 0 }, result: { id: 'v', type: 'video', url: 'oxlyc-local://asset/orb-fixture/assets/video.mp4', createdAt: 100, model: 'fixture' } },
    { id: 'audio', kind: 'audio', title: '生成声音', position: { x: 0, y: 0 }, result: { id: 'a', type: 'audio', url: 'oxlyc-local://asset/orb-fixture/assets/audio.wav', createdAt: 100, model: 'fixture' } },
    { id: 'unclassified', kind: 'asset', title: '未分类图片', position: { x: 0, y: 0 }, meta: { source: 'upload' }, result: { id: 'u', type: 'image', url: 'oxlyc-local://asset/orb-fixture/assets/upload.png', createdAt: 100 } },
  ] })
  Object.assign(window, { oxlycDesktop: { workspace: {
    revealFile: async (payload: unknown) => { fixture.reveals.push(payload); return { ok: true } },
    listFiles: async () => ({ items: [{ id: 'file', kind: 'audio', name: '导入声音.wav', relativePath: 'assets/import.wav' }], truncated: false }),
  } } })
  window.dispatchEvent(new Event('focus'))
}

useProjectCanvasStore.setState({ projectId: 'orb-fixture', activeCanvasId: 'one', canvases: [] })
useGenerationCanvasStore.setState({ nodes: [{ id: 'fixture-image', title: '测试人物', kind: 'image', position: { x: 200, y: 200 },
  meta: { visualTag: 'character' }, result: { id: 'result', type: 'image', url: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="200" height="150"><rect width="200" height="150" fill="%23567890"/></svg>', createdAt: 123456789, model: 'fixture' } }], edges: [], groups: [] })
function Fixture() {
  return <div style={{ fontFamily: 'Segoe UI, sans-serif', color: 'var(--oxlyc-ink)' }}>
    <button id="switch" onClick={() => useProjectCanvasStore.setState({ projectId: 'other' })}>切换项目</button>
    <button id="media" onClick={seedMedia}>混合素材</button>
    <div className="generation-canvas-v2__main" style={{ position: 'relative', height: 650, background: 'var(--oxlyc-bg)', overflow: 'hidden' }}>
      <div className="generation-canvas-v2__stage" style={{ position: 'absolute', inset: 0 }}>原画布 · 视角保持不变</div>
      <CanvasCategoryNavigation />
    </div>
  </div>
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><Fixture /></React.StrictMode>)
