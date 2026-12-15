import { confirmDialog } from '../../design/confirmDialogStore'
import { deleteSubprojectIds } from '../../../electron/shared/deleteSubprojectsTool'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { deleteProjectCanvases, switchProjectCanvas, useProjectCanvasStore } from './projectCanvasStore'

/** Build the scope of the confirmation from the live project, including unsaved foreground nodes. */
function deletionScope(projectId: string, origin: unknown, canvasIds: unknown) {
  const ids = deleteSubprojectIds.parse(canvasIds)
  const project = useProjectCanvasStore.getState()
  if (project.projectId !== projectId || !project.canvases.some(entry => entry.id === origin))
    throw new Error('发起请求的项目或画布已关闭。')
  const entries = new Map(project.canvases.map(entry => [entry.id, entry]))
  const selected = ids.map(id => {
    const scene = entries.get(id)
    if (!scene) throw new Error('子项目已删除或不在当前项目，请重新读取场次列表。')
    const nodes = id === project.activeCanvasId ? useGenerationCanvasStore.getState().nodes : scene.snapshot.nodes
    const busy = nodes.find(node => node.locked || ['queued', 'running', 'recoverable'].includes(node.status || ''))
    if (busy) throw new Error(`「${scene.name}」的「${busy.title}」已锁定或有未结束的任务，请先处理。`)
    return { id, name: scene.name, nodeIds: nodes.map(node => node.id).sort() }
  })
  if (selected.length === entries.size) throw new Error('项目至少需要一张画布。请保留一张，或先新建空白画布再删除所选子项目。')
  return selected
}

export async function confirmAssistantSceneDeletion(projectId: string, origin: unknown, canvasIds: unknown) {
  const scenes = deletionScope(projectId, origin, canvasIds)
  const count = scenes.reduce((sum, scene) => sum + scene.nodeIds.length, 0)
  const confirmed = await confirmDialog({
    title: `删除 ${scenes.length} 个子项目？`,
    message: `以下画布和其中的 ${count} 个节点将从项目移除。此操作无法撤销。硬盘中的图片和视频会保留。`,
    items: scenes.map(scene => `${scene.name}（${scene.nodeIds.length} 个节点）`),
    confirmLabel: `删除 ${scenes.length} 个子项目`, cancelLabel: '取消', tone: 'danger',
  })
  return confirmed ? scenes : null
}

export async function applyAssistantSceneDeletion(projectId: string, origin: unknown, canvasIds: unknown, approval: unknown,
  save: (projectId: string) => Promise<void>) {
  const scenes = deletionScope(projectId, origin, canvasIds)
  if (JSON.stringify(scenes) !== JSON.stringify(approval)) throw new Error('场次或节点清单已变化，请重新核对后删除。')
  const before = useProjectCanvasStore.getState()
  const ids = new Set(scenes.map(scene => scene.id))
  const removed = before.canvases.filter(entry => ids.has(entry.id)).map(entry => entry.id === before.activeCanvasId
    ? { ...entry, snapshot: useGenerationCanvasStore.getState().readDocumentSnapshot() } : entry)
  if (!deleteProjectCanvases([...ids])) throw new Error('子项目清单已变化，删除未执行。')
  const replacement = useProjectCanvasStore.getState().activeCanvasId
  try {
    await save(projectId)
  } catch (error) {
    const current = useProjectCanvasStore.getState()
    if (current.projectId === projectId) {
      // Merge the removed entries back without overwriting edits or recreating other scenes deleted during the save.
      const order = new Map(before.canvases.map((entry, index) => [entry.id, index]))
      const survivors = new Set(current.canvases.map(entry => entry.id))
      const restored = [...current.canvases, ...removed.filter(entry => !survivors.has(entry.id))]
      restored.sort((a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity))
      useProjectCanvasStore.setState({ canvases: restored })
      if (ids.has(before.activeCanvasId) && current.activeCanvasId === replacement) switchProjectCanvas(before.activeCanvasId)
      useGenerationCanvasStore.getState().commitPersistedChange()
    }
    throw error
  }
  return { deleted: scenes.map(({ id, name }) => ({ id, name })), nodeCount: scenes.reduce((sum, s) => sum + s.nodeIds.length, 0) }
}
