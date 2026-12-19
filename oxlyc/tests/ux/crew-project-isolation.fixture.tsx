import React from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import type { DesktopBridge } from '../../src/desktop/bridge'
import { setDesktopActiveProjectId } from '../../src/desktop/activeProject'
import { useCrewCanvasDelivery } from '../../src/workbench/creation/useCrewCanvasDelivery'
import { videoTemplatePackage } from '../../electron/kanban/videoPromptTemplateFixtures'
import { beginProjectTaskReset, finishProjectTaskReset } from '../../src/workbench/project/projectTaskHistoryState'
import { useGenerationCanvasStore } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { useProjectCanvasStore } from '../../src/workbench/project/projectCanvasStore'
import { setActiveWorkbenchProjectSaveTarget } from '../../src/workbench/project/workbenchProjectSession'
import { useDirectorPromptArchiveStore } from '../../src/workbench/creation/directorPromptArchiveStore'

const pending = new Map<string, Array<(value: unknown) => void>>()
let canPersist = true
let revision = 1
const calls = { checks: 0, details: 0 }
const saves: string[] = []
const root = createRoot(document.getElementById('root')!)
function App({ projectId }: { projectId: string }) {
  useCrewCanvasDelivery(projectId)
  return null
}
window.oxlycDesktop = { kanban: {
  agentStatusMtime: async () => { calls.checks++; return revision },
  agentStatus: (projectId: string) => new Promise((resolve) => {
    calls.details++
    pending.set(projectId, [...pending.get(projectId) ?? [], resolve])
  }),
} } as unknown as DesktopBridge

function result(projectId: string) {
  const director = videoTemplatePackage()
  return { ok: true, agents: [
    { assignee: 'film-director', tasks: [
      { id: `${projectId}-director`, projectId, title: '场 1-1', status: 'done', completedAt: 1, result: JSON.stringify(director) },
      { id: `${projectId}-obsolete`, projectId, title: '场 1-2', status: 'done', completedAt: 2,
        result: JSON.stringify({ ...director, schema: 'final-video-prompts/v2' }) },
    ] },
    { assignee: 'production-designer', tasks: [{ id: `${projectId}-art`, projectId, title: '美术', status: 'done', result: JSON.stringify({
      schema: 'production-design-canvas/v1', asset_groups: [{ name: `人物｜${projectId}`, groupKey: `${projectId}:character`, assetType: 'character',
        parentGroup: { key: `${projectId}:1-1`, name: '场 1-1' },
        nodes: [{ assetId: `${projectId}:turnaround`, referenceTag: `@${projectId}人物图`, title: `${projectId}人物图`, prompt: '人物三视图', params: {} }],
      }],
    }) }] },
  ] }
}
Object.assign(window, { isolation: {
  switchTo(projectId: string, ready = true) {
    canPersist = ready
    setDesktopActiveProjectId(projectId)
    useGenerationCanvasStore.setState({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
    useDirectorPromptArchiveStore.getState().hydrate([])
    useProjectCanvasStore.setState({ projectId, activeCanvasId: 'canvas-1-1', canvases: [] })
    setActiveWorkbenchProjectSaveTarget(projectId ? {
      projectId, projectName: projectId, canPersist: () => canPersist,
      saveProject: async (id, payload, name) => { saves.push(id); return { id, payload, name } as never }, onSaved: () => {},
    } : null)
    flushSync(() => root.render(<App projectId={projectId} />))
  },
  resolve(projectId: string, ok = true) {
    const resolvers = pending.get(projectId) ?? []
    pending.delete(projectId)
    resolvers.forEach((resolve) => resolve(ok ? result(projectId) : { ok: false }))
  },
  pending: (projectId: string) => pending.get(projectId)?.length ?? 0,
  ready: () => { canPersist = true },
  refresh: () => { revision++ },
  reset: (id: string) => flushSync(() => beginProjectTaskReset(id)),
  finishReset: (id: string) => flushSync(() => finishProjectTaskReset(id, Date.now())),
  clearNodes: () => useGenerationCanvasStore.setState({ nodes: [], edges: [], groups: [], selectedNodeIds: [] }),
  snapshot: () => ({
    calls,
    nodes: useGenerationCanvasStore.getState().nodes.map((node) => ({ kind: node.kind, title: node.title, id: node.id })),
    archive: useDirectorPromptArchiveStore.getState().entries.map(entry => entry.id),
    receipts: Object.keys(localStorage).filter((key) => key.includes('-delivered')),
    saves,
  }),
} })
