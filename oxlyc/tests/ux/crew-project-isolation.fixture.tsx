import React from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import type { DesktopBridge } from '../../src/desktop/bridge'
import { setDesktopActiveProjectId } from '../../src/desktop/activeProject'
import { useDirectorPromptCanvasDelivery } from '../../src/workbench/creation/useDirectorPromptCanvasDelivery'
import { useProductionDesignCanvasDelivery } from '../../src/workbench/creation/useProductionDesignCanvasDelivery'
import { useGenerationCanvasStore } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { useProjectCanvasStore } from '../../src/workbench/project/projectCanvasStore'
import { setActiveWorkbenchProjectSaveTarget } from '../../src/workbench/project/workbenchProjectSession'
import { useDirectorPromptArchiveStore } from '../../src/workbench/creation/directorPromptArchiveStore'

const pending = new Map<string, Array<(value: unknown) => void>>()
let canPersist = true
let revision = 1
const saves: string[] = []
const root = createRoot(document.getElementById('root')!)
function App({ projectId }: { projectId: string }) {
  useDirectorPromptCanvasDelivery(projectId)
  useProductionDesignCanvasDelivery(projectId)
  return null
}
window.oxlycDesktop = { kanban: {
  agentStatusMtime: async () => revision,
  agentStatus: (projectId: string) => new Promise((resolve) => {
    pending.set(projectId, [...pending.get(projectId) ?? [], resolve])
  }),
} } as unknown as DesktopBridge

function result(projectId: string) {
  const prompt = '当前有效参考素材 / ACTIVE REFERENCES\n@张三人物三视图：锁定当前人物身份外观与站立姿态，与参考一致。'
  const unit = { shot_ids: ['CUT-01'], duration_seconds: 8, audible_speaker: '', prompt }
  return { ok: true, agents: [
    { assignee: 'film-director', tasks: [{ id: `${projectId}-director`, projectId, title: '场 1-1', status: 'done', result: JSON.stringify({
      schema: 'final-video-prompts/v2', script_title: '', first_actor: '张三',
      shots: [{ shot_id: 'CUT-01', duration_seconds: 8, audible_speaker: '' }],
      variants: { '15s': [{ ...unit, unit_id: '15s-001' }], '30s': [{ ...unit, unit_id: '30s-001' }] },
    }) }] },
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
  snapshot: () => ({
    nodes: useGenerationCanvasStore.getState().nodes.map((node) => ({ kind: node.kind, title: node.title })),
    archive: useDirectorPromptArchiveStore.getState().entries,
    receipts: Object.keys(localStorage).filter((key) => key.includes('-delivered')),
    saves,
  }),
} })
