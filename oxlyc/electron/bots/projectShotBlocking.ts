import { readProject } from '../projects/repository'
import { listAvailableModels } from '../capabilityCore/availableModels'
import { selectedAssistantShotModel } from '../capabilityCore/assistantShotModel'
import { type CanvasSnapshot, readCanvas } from '../capabilityCore/canvasGraph'
import { canvasReadView } from '../capabilityCore/canvasReadView'
import type { ProjectGateway } from '../capabilityCore/gateway'
import { isRendererAvailable, requestRenderer } from '../capabilityCore/rendererBridge'
import { resolvePendingShotBlocking } from '../capabilityCore/resolvePendingShotBlocking'
import { assertShotBlockingDraft, shotBlockingDraftKey, shotBlockingPendingOf } from '../shared/shotBlockingDraft'
import { STAGE_SHOT_BLOCKING, REUSE_SHOT_BLOCKING } from '../shared/shotBlockingWorkflow'
import { botShotRequest } from './shotBlockingTool'
import { getShotBlockingModelPreferences } from '../settings/shotBlockingModelPreferences'
import { findGenerationDelivery } from '../capabilityCore/generationDeliveries'
import { shotDeliveryIdFor } from '../capabilityCore/adoptShotDelivery'

async function projectScenes(projectId: string, offset: number) {
  if (isRendererAvailable()) {
    try {
      return await requestRenderer('canvas.scene', { projectId, blockingPlacement: true, request: { action:'list', offset } }, 20000)
    } catch (error) {
      if (!(error instanceof Error) || !error.message.includes('请等待当前项目加载完成')) throw error
    }
  }
  const record = readProject(projectId)
  if (!record) throw new Error('本次 BOT 会话绑定的项目不存在。')
  const canvases = (record.payload as {generationCanvases?:{id:string;name:string}[]} | null)?.generationCanvases
  const entries = Array.isArray(canvases) && canvases.length ? canvases.map(canvas => ({ id:canvas.id, name:canvas.name })) :
    [{ id:'legacy', name:record.name }]
  return { entries:entries.slice(offset,offset + 100), nextOffset:offset + 100 < entries.length ? offset + 100 : null }
}

function describeShot(snapshot: CanvasSnapshot, nodeId: string) {
  const node = snapshot.nodes.find(n => n.id === nodeId)
  const videoId = node?.kind === 'video' ? node.id : node?.meta?.blockingForVideoNodeId
  if (typeof videoId !== 'string') return
  const image = snapshot.nodes.find(n => n.meta?.sceneDraftKey === shotBlockingDraftKey(videoId))
  if (!image) return
  assertShotBlockingDraft(snapshot.nodes,image.id,videoId)
  const meta = image.meta ?? {}
  const result = image.result as { type?:string; id?:string; url?:string; taskId?:string } | undefined
  return { videoId, imageNodeId:image.id, status:image.status || 'idle', modelKey:meta.modelKey, vendor:meta.modelVendor,
    cue:meta.shotBlockingCue, pending:meta.shotBlockingPending, reuse:meta.shotBlockingReuse,
    sourceImageNodeId:meta.blockingBaseImageNodeId, sourceResultId:meta.blockingBaseResultId,
    ...(result?.type === 'image' && result.url && { result:{id:result.id,url:result.url,taskId:result.taskId} }) }
}

export async function runBotShotBlocking(projectId: string, raw: unknown, gateway: ProjectGateway,
  invoke: (method:string, params:Record<string,unknown>)=>Promise<unknown>) {
  const request = botShotRequest.parse(raw)
  if (!readProject(projectId)) throw new Error('本次 BOT 会话绑定的项目不存在。')
  if (request.action === 'scenes') return projectScenes(projectId,request.offset ?? 0)
  if (request.action === 'models') return { models:listAvailableModels(true).filter(m => m.kind === 'image'),
    shotBlockingModelPreferences:getShotBlockingModelPreferences() }
  const {targetCanvasId} = request
  const target = {projectId,targetCanvasId}
  const read = async () => {
    const snapshot = await gateway.readDoc(targetCanvasId)
    if (snapshot.capabilityCanvasId !== targetCanvasId) throw new Error('目标画布与本项目实际读取的场次不同。')
    return snapshot
  }
  if (request.action === 'stage') {
    const drafts = request.drafts.map(draft => ({ ...draft,
      ...(draft.prompt && selectedAssistantShotModel(draft.baseVideoId ? 'edit' : 'initial', draft)),
      preserveVideoPrompt:false,referenceMentions:true }))
    return invoke(STAGE_SHOT_BLOCKING, { ...target, drafts })
  }
  if (request.action === 'reuse') return invoke(REUSE_SHOT_BLOCKING, { ...target,...request.draft,preserveVideoPrompt:false,referenceMentions:true })
  let snapshot = await read()
  if (request.action === 'read') {
    const view = canvasReadView({...readCanvas(snapshot,request.nodeId),targetCanvasId,canvasName:snapshot.capabilitySceneName},request,{nativeOverview:true})
    return {...view,...(request.nodeId && {blocking:describeShot(snapshot,request.nodeId)})}
  }
  const {videoId,imageNodeId} = request
  assertShotBlockingDraft(snapshot.nodes,imageNodeId,videoId)
  let image = snapshot.nodes.find(node => node.id === imageNodeId)!
  const pending = shotBlockingPendingOf(image.meta)
  if (pending) {
    if (pending.mode === 'edit') selectedAssistantShotModel('edit', boundModel(image.meta))
    await resolvePendingShotBlocking(gateway,projectId,targetCanvasId,imageNodeId)
    snapshot = await read()
    assertShotBlockingDraft(snapshot.nodes,imageNodeId,videoId)
    image = snapshot.nodes.find(node => node.id === imageNodeId)!
  }
  const {vendor,modelKey} = boundModel(image.meta)
  if (!image.meta?.shotBlockingReuse && !image.result &&
      !findGenerationDelivery(projectId,shotDeliveryIdFor(projectId,targetCanvasId,imageNodeId,videoId))) {
    if (typeof vendor!=='string' || typeof modelKey!=='string') throw new Error('站位图稿尚未绑定模型，请先选模型并 stage。')
    selectedAssistantShotModel(image.meta?.blockingBaseImageNodeId ? 'edit' : 'initial', {vendor,modelKey})
  }
  return invoke('generate',{...target,nodeId:imageNodeId,blockingForVideoNodeId:videoId,intent:'image',vendor,modelKey,prompt:image.prompt})
}

function boundModel(meta?: Record<string,unknown>) {
  const vendor = meta?.modelVendor ?? meta?.vendor
  return {vendor:typeof vendor === 'string' ? vendor : undefined, modelKey:typeof meta?.modelKey === 'string' ? meta.modelKey : undefined}
}
