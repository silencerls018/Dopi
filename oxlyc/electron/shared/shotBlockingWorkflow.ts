import { z } from 'zod'
import { shotBlockingCue, shotBlockingEndpoints, type SceneCanvasRequest } from './sceneCanvasTool'
import { genericShotDrawingTitle } from './shotBlockingLinks'

export const STAGE_SHOT_BLOCKING = 'canvas.stageShotBlocking'
export const REUSE_SHOT_BLOCKING = 'canvas.reuseShotBlocking'
const id = z.string().trim().min(1).max(200)
const fields = { videoId: id, cue: shotBlockingCue, endpoints:shotBlockingEndpoints.optional(), preserveVideoPrompt:z.boolean().optional(), referenceMentions:z.literal(true).optional(),
  expectedVideoPromptVersion: z.string().regex(/^[a-f0-9]{64}$/).optional(), previousLine: z.string().max(16000).optional() }
export const stageShotDraft = z.object({ ...fields, prompt: z.string().trim().min(1).max(100000).optional(), modelKey: id.optional(),
  vendor: id.optional(), params: z.record(z.union([z.string(),z.number().finite(),z.boolean()])).optional(), baseVideoId: id.optional(),
  newBlockingSpace:z.string().trim().min(1).max(160).optional() }).strict().refine(
  d => (!d.vendor || !!d.modelKey) && !(d.baseVideoId && d.newBlockingSpace) && (d.prompt !== undefined || !(d.modelKey || d.params || d.baseVideoId || d.newBlockingSpace)),
  '新空间首图与底图互斥。指定供应商时请提供模型；只修视频文字时请只传 videoId、cue 和版本信息。')
export const reuseShotDraft = z.object({ ...fields, sourceVideoId: id, prompt: z.string().trim().min(1).max(100000).optional(), replace: z.boolean().optional() }).strict()
export type ShotOperation = (z.infer<typeof stageShotDraft> | z.infer<typeof reuseShotDraft>) & { title?: string }

export function parseShotBlockingRpc(method: string, params: Record<string, unknown>) {
  const { expectedCanvasId: _origin, canvasAssistantLease: _lease, ...input } = params
  if (method === STAGE_SHOT_BLOCKING) {
    return z.object({projectId:id,targetCanvasId:id,drafts:z.array(stageShotDraft).min(1).max(100)}).strict().parse(input)
  }
  const {projectId,targetCanvasId,...request}=z.object({projectId:id,targetCanvasId:id,...reuseShotDraft.shape}).strict().parse(input)
  return {projectId,targetCanvasId,drafts:[request]}
}

/** Existing scene tools keep their original authorization. Continuity updates use one target snapshot. */
export function sceneShotOperations(request: SceneCanvasRequest): ShotOperation[] | undefined {
  if (request.action !== 'place' || !request.drafts?.some(d=>d.baseBlockingFromVideoNodeId || d.reuseBlockingFromVideoNodeId || d.blockingCueOnly || d.shotBlockingEndpoints)) return
  if (request.nodeIds?.length) throw new Error('请将逐镜站位与移入其他节点分开提交。')
  return request.drafts.map(d=>{
    if (!d.blockingForVideoNodeId || !d.shotBlockingCue || d.kind!=='image' || d.references || d.blocking)
      throw new Error('本批只能提交含视频 ID 与站位说明的逐镜图片。')
    const shared={videoId:d.blockingForVideoNodeId,cue:d.shotBlockingCue,...(d.shotBlockingEndpoints && {endpoints:d.shotBlockingEndpoints})}
    if(d.blockingCueOnly) return stageShotDraft.parse(shared)
    const operation = d.reuseBlockingFromVideoNodeId
      ? reuseShotDraft.parse({...shared,sourceVideoId:d.reuseBlockingFromVideoNodeId,prompt:d.prompt,replace:d.replaceBlockingResult})
      : stageShotDraft.parse({...shared,prompt:d.prompt,modelKey:d.modelKey,vendor:d.vendor,params:d.params,baseVideoId:d.baseBlockingFromVideoNodeId,newBlockingSpace:d.newBlockingSpace})
    return genericShotDrawingTitle(d.title) ? operation : { ...operation, title: d.title }
  })
}
