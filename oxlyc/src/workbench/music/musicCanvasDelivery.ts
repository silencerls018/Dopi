import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { createGenerationNode } from '../generationCanvas/model/graphOps'
import { useWorkbenchStore } from '../workbenchStore'
import type { MusicDelivery } from '../../../electron/music/musicContract'

export function deliverMusicToCanvas(delivery: MusicDelivery): void {
  const project = useProjectCanvasStore.getState()
  const { target, asset } = delivery
  if (project.projectId !== target.projectId) throw new Error('目标项目暂未打开，音乐仍在待导入列表。')
  const canvas = project.canvases.find((entry) => entry.id === target.canvasId)
  if (!canvas) throw new Error('目标画布已不存在，音乐文件仍保留在工作台。')
  const store = useGenerationCanvasStore.getState()
  const active = project.activeCanvasId === target.canvasId
  const nodes = active ? store.nodes : canvas.snapshot.nodes
  const id = `music-${delivery.id}`
  if (nodes.some((node) => node.meta?.musicImportId === delivery.id)) return
  const result = { id: `${id}-result`, type: 'audio' as const, url: asset.data.url, createdAt: Date.now() }
  const meta = {
    source: 'music-workbench',
    audioTag: 'music',
    musicImportId: delivery.id,
    license: delivery.license,
    musicSourceUrl: delivery.sourceUrl,
    workspaceRelativePath: asset.data.relativePath,
  }
  if (active) {
    const workbench = useWorkbenchStore.getState()
    if (workbench.categories.some((category) => category.id === 'audio' && category.isHidden))
      workbench.setCategories(workbench.categories.map((category) => category.id === 'audio' ? { ...category, isHidden: false } : category))
    workbench.setActiveCategoryId('audio')
    const node = store.addNode({ kind: 'audio', title: asset.name, categoryId: 'audio', meta, select: true })
    store.updateNode(node.id, { result, history: [result], status: 'success' })
    if (typeof window !== 'undefined')
      window.dispatchEvent(new CustomEvent('oxlyc-focus-generation-node', { detail: { nodeId: node.id } }))
  } else {
    const node = {
      ...createGenerationNode({ id, kind: 'audio', title: asset.name, prompt: '', x: 120, y: 120 + nodes.length * 24 }),
      categoryId: 'audio',
      meta,
      result,
      history: [result],
      status: 'success' as const,
    }
    useProjectCanvasStore.setState({
      transientSceneCreations: [{ canvasId: canvas.id, nodeIds: [node.id] }],
      canvases: project.canvases.map((entry) =>
        entry.id === canvas.id
          ? { ...entry, updatedAt: Date.now(), snapshot: { ...entry.snapshot, nodes: [...entry.snapshot.nodes, node] } }
          : entry,
      ),
    })
    store.commitPersistedChange()
  }
}
