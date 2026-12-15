import { readProject, saveProject, projectDirById } from '../projects/repository'
import { readDramaVideoAssets } from '../dramaAssets/videoAssetDirectory'
import { ensureSceneFolder } from '../workspace/sceneFolder'
import { requestRenderer } from './rendererBridge'
import { assertCanvasAssistantAction } from './canvasAssistantScope'
import { videoAssetSectionHeader } from '../shared/assetReferenceName'

type SceneDocument = { id: string; name: string; snapshot: unknown }
type ScenePayload = { generationCanvases?: SceneDocument[]; generationCanvas?: unknown; activeGenerationCanvasId?: string }
type ToolData = { projectId: string; expectedCanvasId: unknown; [key: string]: unknown }

/** The renderer shares the scene planner with the UI. It never activates or writes a background project. */
export async function runProjectSceneTool(method: string, data: ToolData, lease: Record<string, unknown>,
  isProjectOpen?: (id: string) => boolean): Promise<unknown> {
  const { projectId } = data
  const live = () => requestRenderer(method, data, 20000)
  if (!isProjectOpen || isProjectOpen(projectId)) return live()

  const original = readProject(projectId)
  if (!original) throw new Error('找不到本次会话绑定的项目。')
  const payload = original.payload as ScenePayload
  const origin = data.expectedCanvasId
  const canvases = payload.generationCanvases?.length ? payload.generationCanvases
    : payload.generationCanvas && (origin === 'canvas-1-1' || origin === 'legacy') ? [{ id: origin, name: '1-1', snapshot: payload.generationCanvas }] : []
  if (!canvases.some(entry => entry.id === origin)) throw new Error('原画布已删除，请重新选择画布。')
  const request = data.request as { action?: string; nodeIds?: unknown[]; drafts?: {prompt?: string}[] } | undefined
  const needsLibrary = request?.action === 'place' && (request.nodeIds?.length || request.drafts?.some(draft => videoAssetSectionHeader.test(draft.prompt ?? '')))
  const root = needsLibrary ? projectDirById(projectId) : undefined
  const plan = await requestRenderer('canvas.plan-background-scene', { ...data, method, canvases,
    ...(root && { assets: readDramaVideoAssets(root, projectId) }) }, 20000) as { result: Record<string, unknown>; changed?: SceneDocument[] }
  assertCanvasAssistantAction(lease, method)
  if (isProjectOpen(projectId)) return live()
  if (request?.action !== 'place' || plan.result.status === 'blocked') return plan.result
  if (plan.changed?.length) {
    const latest = readProject(projectId)
    if (!latest) throw new Error('原项目已关闭或删除。')
    const current = latest.payload as ScenePayload
    if (JSON.stringify(current.generationCanvases ?? current.generationCanvas) !== JSON.stringify(payload.generationCanvases ?? payload.generationCanvas))
      throw new Error('后台画布在工具执行期间已变化，请重新读取后重试。')
    const changes = new Map(plan.changed.map(entry => [entry.id, entry]))
    const next = canvases.map(entry => changes.get(entry.id) ?? entry)
    const existing = new Set(canvases.map(entry => entry.id))
    next.push(...plan.changed.filter(entry => !existing.has(entry.id)))
    const active = next.find(entry => entry.id === current.activeGenerationCanvasId) ?? next[0]
    saveProject(projectId, { ...latest, payload: { ...current, generationCanvases: next, activeGenerationCanvasId: active.id,
      generationCanvas: changes.has(active.id) ? active.snapshot : current.generationCanvas ?? active.snapshot } })
  }
  if (typeof plan.result.scene === 'string') ensureSceneFolder(projectId, plan.result.scene)
  return plan.result
}
