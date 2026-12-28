import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import '@mantine/core/styles.css'
import i18n from '../../src/i18n'
import '../../src/theme/oxlyc-tokens.css'
import '../../src/workbench/workbench.css'
import '../../src/workbench/generationCanvas/styles/generationCanvas.css'
import '../../src/workbench/generationCanvas/styles/canvasThemePicker.css'
import { CanvasSceneSwitcher } from '../../src/workbench/generationCanvas/components/CanvasSceneSwitcher'
import type { GenerationCanvasNode, GenerationNodeResult } from '../../src/workbench/generationCanvas/model/generationCanvasTypes'
import { useGenerationQueueStore as queue } from '../../src/workbench/generationCanvas/runner/generationQueueStore'
import { runGenerationNode } from '../../src/workbench/generationCanvas/runner/generationRunController'
import { useGenerationCanvasStore as graph } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { hydrateProjectCanvases } from '../../src/workbench/project/projectCanvasStore'
import { createDefaultWorkbenchProjectPayload } from '../../src/workbench/project/projectRecordSchema'

await i18n.changeLanguage('zh-CN')
const theme = new URLSearchParams(location.search).has('light') ? 'light' : 'dark'
document.documentElement.dataset.theme = theme
const projectId = 'scene-status'
const kinds = ['image', 'video', 'audio'] as const
type Kind = typeof kinds[number]
const generationCanvases = Array.from({ length: 9 }, (_, i) =>
  Array.from({ length: i === 0 ? 57 : i === 2 ? 30 : 2 }, (_, j) => {
    const name = (i + 1) + '-' + ((i === 2 ? 100 : 0) + j + 1)
    const nodes = kinds.map((kind, index): GenerationCanvasNode => ({
      kind, id: name + kind, title: kind, prompt: '雨后的小巷', position: { x: index * 400, y: 0 },
      ...(kind === 'video' && { meta: { modelKey: 'libtv-seedance-25', archetype: { id: 'libtv-seedance-25', modeId: 'multimodal' } } }),
    }))
    return { id: name, name, createdAt: 1, updatedAt: 1, snapshot: { nodes, edges: [], groups: [] } }
  })).flat()
graph.getState().restoreSnapshot(hydrateProjectCanvases(projectId, { ...createDefaultWorkbenchProjectPayload(),
  activeGenerationCanvasId: '1-7', generationCanvases }))

// Exercise the real runner, queue and cross-canvas writeback. Only the provider is simulated.
const pending = new Map<string, (success: boolean) => Promise<void>>()
function start(canvasId: string, kind: Kind) {
  const id = canvasId + kind
  return new Promise<void>((ready, failed) => {
    const job: Promise<GenerationNodeResult> = runGenerationNode(id, {
      origin: { projectId, canvasId, sceneName: canvasId, nodeTitle: kind },
      retry: { maxAttempts: 1 },
      executor: (_, context) => new Promise<GenerationNodeResult>((resolve, reject) => {
        context?.onProgress?.({ phase: 'generating', taskId: id, message: '生成中' })
        pending.set(id, async success => {
          pending.delete(id)
          if (success) resolve({ id, type: kind, taskKind: kind, url: location.origin + '/image/' + id, createdAt: Date.now() })
          else reject(new Error('fixture generation failed'))
          await job.catch(error => { if (success || error.message !== 'fixture generation failed') throw error })
        })
        ready()
      }),
    })
    void job.catch(failed)
  })
}
Object.assign(window, { sceneRuns: {
  start,
  finish: (scene: string, kind: Kind, success = true) => pending.get(scene + kind)!(success),
  enqueue: (canvasId: string) => queue.getState().enqueueBatch([[canvasId + 'image']], { projectId, canvasId }),
  cancel: (batchId: string) => queue.getState().cancelBatchRemaining(batchId),
} })

export function Stage() {
  const [width, setWidth] = React.useState(window.innerWidth)
  React.useEffect(() => {
    const resize = () => setWidth(window.innerWidth)
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])
  return <MantineProvider forceColorScheme={theme}>
    <div className="generation-canvas-v2__main" data-canvas-theme={theme === 'dark' ? 'flow' : 'classic'}
      style={{ position: 'fixed', inset: 0, display: 'flex', justifyContent: 'center', alignItems: 'end',
        background: 'var(--oxlyc-paper)', paddingBottom: 20 }}>
      <CanvasSceneSwitcher availableWidth={width - 24} />
    </div>
  </MantineProvider>
}
createRoot(document.getElementById('root')!).render(<Stage />)
