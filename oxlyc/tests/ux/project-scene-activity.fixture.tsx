import React from 'react'
import { createRoot } from 'react-dom/client'
import type { DesktopBridge } from '../../src/desktop/bridge'
import '../../src/i18n'
import { useCurrentProjectAssets } from '../../src/workbench/assets/useAllProjectAssets'
import ProjectExplorerSidebar from '../../src/workbench/explorer/ProjectExplorerSidebar'
import type { GenerationCanvasNode, GenerationNodeResult } from '../../src/workbench/generationCanvas/model/generationCanvasTypes'
import { MagicReferenceButton } from '../../src/workbench/generationCanvas/nodes/MagicReferenceButton'
import { useGenerationQueueStore } from '../../src/workbench/generationCanvas/runner/generationQueueStore'
import { runGenerationNode } from '../../src/workbench/generationCanvas/runner/generationRunController'
import { useGenerationCanvasStore as graph } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { subscribeDesktopGenerationActivity } from '../../src/workbench/generationCanvas/store/liveNodeRuns'
import type { GenerationCanvasScope } from '../../electron/shared/canvasGenerationDelivery'
import { hydrateProjectCanvases, switchProjectCanvas, useProjectCanvasStore } from '../../src/workbench/project/projectCanvasStore'
import { createDefaultWorkbenchProjectPayload } from '../../src/workbench/project/projectRecordSchema'
import { useWorkbenchStore } from '../../src/workbench/workbenchStore'

const activity = new URLSearchParams(location.search).has('activity')
const projects = ['A', 'B'].map(id => ({ id, name: '项目' + id, createdAt: 1, updatedAt: 1 }))
const target: GenerationCanvasNode = { id: 'target', title: '镜头', kind: 'video', prompt: '@透明素材', position: { x: 0, y: 0 },
  meta: { modelKey: 'libtv-seedance-25', archetype: { id: 'libtv-seedance-25', modeId: 'multimodal' } } }
const cast: GenerationCanvasNode = { id: 'cast', kind: 'asset', title: '透明素材', categoryId: 'cast', position: { x: 0, y: 0 },
  result: { id: 'picture', type: 'image', url: 'oxlyc-local://asset/A/1-22/cast/portrait.png', createdAt: 1 } }
const scenes = Array.from({ length: 22 }, (_, index) => {
  const number = index + 1
  const nodes = number === 22 ? [cast] : number === 4 ? [target] : number === 1
    ? [target, { ...target, id: 'second' }].map(node => ({ ...node, prompt: '街边一盏灯' })) : []
  return { id: 'canvas-1-' + number, name: '1-' + number, createdAt: 1, updatedAt: 1, snapshot: { nodes, edges: [], groups: [] } }
})
function open(projectId: string) {
  const canvases = projectId === 'A' ? scenes : scenes.map(scene => ({ ...scene,
    snapshot: { ...scene.snapshot, nodes: scene.name === '1-4' ? [target] : [] } }))
  graph.getState().restoreSnapshot(hydrateProjectCanvases(projectId, { ...createDefaultWorkbenchProjectPayload(),
    activeGenerationCanvasId: activity ? 'canvas-1-1' : 'canvas-1-4', generationCanvases: canvases }))
}
open('A')
useWorkbenchStore.getState().setSidebarCollapsed(true)
const requests: string[] = []
const file = (projectId: string, path: string) => ({
  id: path, projectId, name: path.split('/').pop()!, data: { mediaType: 'image', relativePath: path },
})
let finishPage: () => void
const lastPage = new Promise<void>(resolve => { finishPage = resolve })
let desktopJobs: ((running: GenerationCanvasScope[]) => void) | undefined
window.oxlycDesktop = {
  capability: { onGenerationActivity(listener: typeof desktopJobs) { desktopJobs = listener; return () => { desktopJobs = undefined } } },
  projects: { readAsync: async () => null },
  assets: { list: async ({ projectId, cursor }: { projectId: string; cursor?: string }) => {
    requests.push(projectId + '/' + (cursor || 'first'))
    if (projectId === 'B') return { items: [file('B', '1-22/images/透明素材.png')], cursor: null }
    if (!cursor) return { items: Array.from({ length: 500 }, (_, i) => file('A', 'assets/' + i + '.png')), cursor: 'next' }
    await lastPage
    return { items: [file('B', '1-22/images/透明素材.png'), file('A', '1-22/images/透明素材.png')], cursor: null }
  } },
} as unknown as DesktopBridge

const finishes = new Map<string, (success: boolean) => void>()
let batch = ''
Object.assign(window, { scenesFixture: {
  requests, finishPage, open,
  backgroundJob(running: boolean) { desktopJobs?.(running ? [{ projectId: 'B', canvasId: 'canvas-1-1' }] : []) },
  start(id: string) {
    void runGenerationNode(id, { retry: { maxAttempts: 1 }, executor: () => new Promise<GenerationNodeResult>((resolve, reject) => {
      finishes.set(id, success => success ? resolve({ id, type: 'video', url: 'local-' + id, createdAt: 1 }) : reject(new Error('fixture failure')))
    }) }).catch(() => {})
  },
  settle(id: string, success: boolean) { finishes.get(id)!(success) },
  enqueue() { batch = useGenerationQueueStore.getState().enqueueBatch([['waiting']], { projectId: 'A', canvasId: 'canvas-1-10' }) },
  cancel() { useGenerationQueueStore.getState().cancelBatchRemaining(batch) },
} })
function Chooser() {
  const { assets, loading } = useCurrentProjectAssets()
  const nodes = graph(state => state.nodes)
  const edges = graph(state => state.edges)
  const selected = nodes.find(node => node.id === edges[0]?.source)
  return <div style={{ padding: 40 }}>
    <MagicReferenceButton node={nodes[0]} assets={assets} assetsLoading={loading} />
    <output data-reference={selected?.result?.url || ''} data-category={selected?.categoryId} />
  </div>
}
function Library() {
  const projectId = useProjectCanvasStore(state => state.projectId)
  React.useEffect(subscribeDesktopGenerationActivity, [])
  return <div style={{ display: 'flex', height: '100vh' }}>
    <ProjectExplorerSidebar projects={projects} projectId={projectId} libraryActive
      onOpenProjectCanvas={(_, canvasId) => { switchProjectCanvas(canvasId) }} />
  </div>
}
createRoot(document.getElementById('root')!).render(activity ? <Library /> : <Chooser />)
