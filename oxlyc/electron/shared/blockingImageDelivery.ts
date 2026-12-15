import type { SceneBlockingBridge, SceneBlockingLookup, SceneBlockingSnapshot } from './sceneBlocking'
import { isLocalBlockingTemplate } from './sceneBlocking'
import type { BlockingGenerationBridge } from './blockingGeneration'

type ImageScope = SceneBlockingLookup & { sceneId: string; canvasId: string; slot: 'A' | 'B' }
type ImagePlan = { scope: ImageScope; snapshot: SceneBlockingSnapshot; prompt: string; renderedLocalPrompt?: string }
type BlockingImageDraft = { prompt: string; plan?: ImagePlan }

export const blockingNodeImageNotice = '已按节点提示词生成站位图。可在「本场站位图」中采用这张图。'

export async function captureBlockingImage(
  meta: Record<string, unknown> | undefined, prompt: string, projectId: string, canvasId: string,
  inspect: SceneBlockingBridge['inspect'], preview?: BlockingGenerationBridge['previewLocalDraft'],
): Promise<BlockingImageDraft | undefined> {
  const slot = meta?.sceneBlockingSlot
  const sceneId = meta?.sceneBlockingSceneId
  if ((slot !== 'A' && slot !== 'B') || typeof sceneId !== 'string') return
  const lookup = { projectId, canvasId, sceneId }
  const nodePrompt = prompt.trim()
  const lastPlanPrompt = typeof meta?.sceneBlockingPlanPrompt === 'string' ? meta.sceneBlockingPlanPrompt.trim() : undefined
  for (let attempt = 0; attempt < 2; attempt++) {
    const snapshot = await inspect(lookup)
    if (snapshot.sourceIssue) throw new Error(snapshot.sourceIssue)
    const record = snapshot.record
    if (!record) throw new Error('请先在「本场站位图」保存本场的站位计划。')
    if (record.canvasId !== canvasId) throw new Error('请在「本场站位图」核对本节点与场次画布的关联。')
    if (slot === 'B' && !record.movement.trim()) throw new Error('请先在「本场站位图」保存调度动作。')

    const frame = record[slot]
    // Older nodes have no saved baseline. A differing prompt may be a canvas edit, so keep it.
    if (nodePrompt !== frame.prompt.trim() && nodePrompt !== lastPlanPrompt) {
      if (!nodePrompt) throw new Error('请填写站位图片节点的绘图提示词。')
      return { prompt: nodePrompt }
    }
    if (!frame.prompt.trim()) throw new Error('请先在「本场站位图」保存这一阶段的绘图提示词。')

    let renderedLocalPrompt: string | undefined
    if (preview && isLocalBlockingTemplate(frame)) {
      const draft = await preview({ projectId, sceneId })
      if (draft.revision !== record.revision) continue
      renderedLocalPrompt = draft[slot]?.prompt
    }
    return { prompt: renderedLocalPrompt ?? frame.prompt, plan: { scope: { ...lookup, slot }, snapshot, prompt: frame.prompt, renderedLocalPrompt } }
  }
  throw new Error('本场站位正在更新，请稍后重试生成。')
}

export async function deliverBlockingImage(plan: ImagePlan, url: string, bridge: Pick<SceneBlockingBridge, 'inspect' | 'adoptImage'>) {
  const { projectId, sceneId, canvasId, slot } = plan.scope
  const latest = await bridge.inspect({ projectId, sceneId, canvasId })
  const previous = plan.snapshot.record!
  const colorsChanged = previous[slot].actors.some(actor => latest.colors?.[actor.id] !== plan.snapshot.colors?.[actor.id])
  // An update to the other slot or shot bindings does not invalidate this paid result.
  if (!latest.record || latest.sourceIssue || colorsChanged || latest.record.canvasId !== canvasId ||
    JSON.stringify(previous.source) !== JSON.stringify(latest.record.source) ||
    (slot === 'B' && latest.record.movement !== previous.movement) ||
    JSON.stringify(latest.record[slot]) !== JSON.stringify(previous[slot])) {
    throw new Error('原站位已更新，图片仍保存在生成节点，可在本场站位中选择采用。')
  }
  await bridge.adoptImage({ ...plan.scope, expectedRevision: latest.record.revision, url,
    ...(plan.renderedLocalPrompt && { renderedLocalPrompt: plan.renderedLocalPrompt }) })
}
