import { liveSceneRequest } from '../../../electron/shared/liveCanvasScenes'
import { getDesktopBridge } from '../../desktop/bridge'
import { applyAssistantSceneDeletion, confirmAssistantSceneDeletion } from '../project/assistantSceneDeletion'
import { createProjectCanvas, switchProjectCanvas, useProjectCanvasStore } from '../project/projectCanvasStore'
import { getActiveWorkbenchProjectId, isWorkbenchProjectPersistenceReady } from '../project/workbenchProjectSession'

type Rename = (projectId: string, canvasId: string, oldName: string, newName: string) => Promise<string | null>
let renameScene: Rename | undefined
export function registerSceneRename(handler: Rename) {
  renameScene = handler
  return () => { if (renameScene === handler) renameScene = undefined }
}

export async function manageLiveCanvasScenes(projectId: string, input: unknown, save: (projectId: string) => Promise<void>) {
  const request = liveSceneRequest.parse(input)
  const read = () => {
    const project = useProjectCanvasStore.getState()
    if (!projectId || projectId !== getActiveWorkbenchProjectId() || project.projectId !== projectId || !isWorkbenchProjectPersistenceReady(projectId)) {
      throw new Error('请在 Dopi 中打开目标项目并等待画布加载。')
    }
    return project
  }
  const state = read()
  if (request.action === 'list') {
    return { activeCanvasId: state.activeCanvasId, scenes: state.canvases.map(({ id, name }) => ({ canvasId: id, name })) }
  }
  if (request.action === 'create') {
    const workspace = getDesktopBridge()?.workspace
    if (!workspace?.ensureSceneFolder) throw new Error('场次目录服务尚未就绪。')
    const folder = await workspace.ensureSceneFolder({ projectId, name: request.name })
    const existing = read().canvases.find(scene => scene.name === folder.name)
    if (existing) switchProjectCanvas(existing.id)
    const canvasId = existing?.id ?? createProjectCanvas(folder.name).id
    await save(projectId)
    return { canvasId, name: folder.name, created: !existing }
  }
  const scene = state.canvases.find(entry => entry.id === request.canvasId)
  if (!scene) throw new Error('目标场次已删除或属于其他项目。')
  if (request.action === 'delete') {
    const ids = [scene.id]
    const approval = await confirmAssistantSceneDeletion(projectId, state.activeCanvasId, ids)
    if (!approval) return { cancelled: true }
    read()
    return applyAssistantSceneDeletion(projectId, state.activeCanvasId, ids, approval, save)
  }
  if (request.action === 'rename') {
    const name = request.name === scene.name ? scene.name : await renameScene?.(projectId, scene.id, scene.name, request.name)
    if (!name) throw new Error('场次重命名失败，请核对目标名称和素材目录。')
    return { canvasId: scene.id, name }
  }
  switchProjectCanvas(scene.id)
  await save(projectId)
  return { canvasId: scene.id, name: scene.name }
}
