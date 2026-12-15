import { shotBlockingCue } from '../shared/sceneCanvasTool'
import { assertShotBlockingDraft, shotBlockingControls, shotBlockingPendingOf } from '../shared/shotBlockingDraft'
import { selectedAssistantShotModel } from './assistantShotModel'
import type { ProjectGateway } from './gateway'
import { writeShotBlocking } from './shotBlockingWorkflow'

const canvasResolutions = new Map<string,Promise<void>>()

/** Resolve only the existing node's saved dependency against the same snapshot used for placement. */
export async function resolvePendingShotBlocking(gateway: ProjectGateway, projectId: string, canvasId: string, imageId: string) {
  const key = JSON.stringify([projectId,canvasId])
  const previous = canvasResolutions.get(key)
  const work = (previous ? previous.catch(()=>{}) : Promise.resolve()).then(()=>resolveOne(gateway,projectId,canvasId,imageId))
  canvasResolutions.set(key,work)
  try { await work } finally { if (canvasResolutions.get(key) === work) canvasResolutions.delete(key) }
}

async function resolveOne(gateway: ProjectGateway, projectId: string, canvasId: string, imageId: string) {
  const before = await gateway.readDoc(canvasId)
  if (before.capabilityCanvasId !== canvasId) throw new Error('站位图所属画布已变化。')
  const image = before.nodes.find(node => node.id === imageId)
  const videoId = image?.meta?.blockingForVideoNodeId
  if (!image || typeof videoId !== 'string') throw new Error('找不到本站位图对应的视频。')
  assertShotBlockingDraft(before.nodes,image.id,videoId)
  const pending = shotBlockingPendingOf(image.meta)
  if (!pending) return
  const cue = shotBlockingCue.parse(image.meta?.shotBlockingCue)
  let modelKey = typeof image.meta?.modelKey === 'string' ? image.meta.modelKey : undefined
  const savedVendor = image.meta?.modelVendor ?? image.meta?.vendor
  let vendor = typeof savedVendor === 'string' ? savedVendor : undefined
  if (pending.mode === 'edit' && !modelKey) {
    const selected = selectedAssistantShotModel('edit')
    modelKey=selected.modelKey
    vendor=selected.vendor
  }
  const operation = pending.mode === 'reuse' ? {videoId,cue,sourceVideoId:pending.sourceVideoId} :
    {videoId,cue,baseVideoId:pending.sourceVideoId,prompt:image.prompt,modelKey,vendor:modelKey ? vendor : undefined,
      params:shotBlockingControls(image.meta)}
  if (pending.mode === 'edit' && !image.prompt?.trim()) throw new Error('请先填写本镜的站位变化。')
  const source = before.nodes.find(n => n.kind === 'image' && n.meta?.blockingForVideoNodeId === pending.sourceVideoId &&
    n.meta?.sceneDraftKey === 'shot-blocking:'+pending.sourceVideoId)
  const explicitlyAdopted = source && image.meta?.blockingBaseImageNodeId === source.id && image.meta?.blockingBaseAdoptedDeliveryId
  const placement = await writeShotBlocking({...gateway,readDoc:async()=>before},projectId,canvasId,[operation],
    undefined,{preferCurrentSource:!explicitlyAdopted})
  if (!placement.drafts.some(item => item.imageNodeId === imageId && item.sourceResultId))
    throw new Error('前镜站位图仍无已选成图，请先完成前镜。')
}
