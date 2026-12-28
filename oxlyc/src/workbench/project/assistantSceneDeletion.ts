import { confirmDialog } from '../../design/confirmDialogStore'
import i18n from '../../i18n'
import { deleteSubprojectIds } from '../../../electron/shared/deleteSubprojectsTool'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { deleteProjectCanvases, switchProjectCanvas, useProjectCanvasStore } from './projectCanvasStore'

/** Build the scope of the confirmation from the live project, including unsaved foreground nodes. */
function deletionScope(projectId: string, origin: unknown, canvasIds: unknown) {
  const ids = deleteSubprojectIds.parse(canvasIds)
  const project = useProjectCanvasStore.getState()
  if (project.projectId !== projectId || !project.canvases.some(entry => entry.id === origin))
    throw new Error(i18n.t('runtime.capability.sceneDeletion.closed'))
  const entries = new Map(project.canvases.map(entry => [entry.id, entry]))
  const selected = ids.map(id => {
    const scene = entries.get(id)
    if (!scene) throw new Error(i18n.t('runtime.capability.sceneDeletion.missing'))
    const nodes = id === project.activeCanvasId ? useGenerationCanvasStore.getState().nodes : scene.snapshot.nodes
    const busy = nodes.find(node => node.locked || ['queued', 'running', 'recoverable'].includes(node.status || ''))
    if (busy) throw new Error(i18n.t('runtime.capability.sceneDeletion.busy', { scene: scene.name, node: busy.title }))
    return { id, name: scene.name, nodeIds: nodes.map(node => node.id).sort() }
  })
  if (selected.length === entries.size) throw new Error(i18n.t('runtime.capability.sceneDeletion.lastCanvas'))
  return selected
}

export async function confirmAssistantSceneDeletion(projectId: string, origin: unknown, canvasIds: unknown) {
  const scenes = deletionScope(projectId, origin, canvasIds)
  const count = scenes.reduce((sum, scene) => sum + scene.nodeIds.length, 0)
  const confirmed = await confirmDialog({
    title: i18n.t('runtime.capability.sceneDeletion.title', { count: scenes.length }),
    message: i18n.t('runtime.capability.sceneDeletion.message', { count }),
    items: scenes.map(scene => i18n.t('runtime.capability.sceneDeletion.item', { name: scene.name, count: scene.nodeIds.length })),
    confirmLabel: i18n.t('runtime.capability.sceneDeletion.confirm', { count: scenes.length }),
    cancelLabel: i18n.t('common.cancel'),
    tone: 'danger',
  })
  return confirmed ? scenes : null
}

export async function applyAssistantSceneDeletion(projectId: string, origin: unknown, canvasIds: unknown, approval: unknown,
  save: (projectId: string) => Promise<void>) {
  const scenes = deletionScope(projectId, origin, canvasIds)
  if (JSON.stringify(scenes) !== JSON.stringify(approval)) throw new Error(i18n.t('runtime.capability.sceneDeletion.review'))
  const before = useProjectCanvasStore.getState()
  const ids = new Set(scenes.map(scene => scene.id))
  const removed = before.canvases.filter(entry => ids.has(entry.id)).map(entry => entry.id === before.activeCanvasId
    ? { ...entry, snapshot: useGenerationCanvasStore.getState().readDocumentSnapshot() } : entry)
  if (!deleteProjectCanvases([...ids])) throw new Error(i18n.t('runtime.capability.sceneDeletion.changed'))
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
