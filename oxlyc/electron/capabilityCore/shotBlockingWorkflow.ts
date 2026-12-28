import fs from 'node:fs/promises'
import { readCatalog } from '../catalog/catalogStore'
import { projectDirById } from '../projects/repository'
import { applyShotBlockingCue, assertBlockingContinuitySource, assertBlockingVideo, assertShotBlockingDraft, formatShotBlockingCue, generationModelControls, legacyShotDiagramRefs, shotBlockingDraftKey, shotBlockingDrawingPrompt } from '../shared/shotBlockingDraft'
import { hasIntegratedBlocking } from '../shared/shotBlockingContinuity'
import { getShotBlockingModelPreferences } from '../settings/shotBlockingModelPreferences'
import type { ShotModelPhase, ShotModelIdentity } from '../shared/shotBlockingModelChoice'
import type { ShotOperation } from '../shared/shotBlockingWorkflow'
import { arrangeCanvasDrafts, createCanvasDraft, type CanvasNode, type CanvasSnapshot } from './canvasGraph'
import { resolveAttachmentAsset } from './canvasAttachmentReader'
import { canvasPromptVersion } from './canvasReadView'
import { findAdoptedShotBase } from './adoptShotDelivery'
import { assertAdoptedShotHistory } from '../shared/shotBlockingBase'
import type { ProjectGateway } from './gateway'
import { syncShotBlockingMentions } from '../shared/shotBlockingMentions'
import { shotBlockingResultCue } from '../shared/shotBlockingResultCue'
import { materializeShotBlockingEdges } from '../shared/shotBlockingAssetEdges'
import { shotPlacementOrigin } from '../shared/shotBlockingOrigin'
import { shotDrawingTitle } from '../shared/shotBlockingLinks'
import { stagedShotBlockingPlan } from '../shared/shotBlockingChatPlan'
import { deferredShotVideoIntent, deferredShotVideoReceipt, shotCueWriteBlockReason, shotWriteBlockedReceipt } from '../shared/shotCueWriteBlockReason'

type ImageResult = Record<string,unknown> & {id:string;url:string;type:'image'}
type ShotReceipt = {videoId:string;imageNodeId:string;managedLine:string;videoPromptVersion:string;sourceImageNodeId?:string;sourceResultId?:string}
const equal = (a:unknown,b:unknown) => JSON.stringify(a) === JSON.stringify(b)
export class ShotWriteBlockedError extends Error {
  constructor(message: string, readonly receipt: NonNullable<ReturnType<typeof shotWriteBlockedReceipt>>) { super(message) }
}
function boundImage(nodes:CanvasNode[],videoId:string) {
  assertBlockingVideo(nodes,videoId)
  const matches=nodes.filter(n=>n.meta?.sceneDraftKey===shotBlockingDraftKey(videoId)||n.meta?.blockingForVideoNodeId===videoId)
  if(matches.length>1) throw new Error('一个镜头存在多张站位图，请先核对重复节点。')
  if(matches[0]) assertShotBlockingDraft(nodes,matches[0].id,videoId)
  return matches[0]
}

async function checkImageFile(projectId:string,url:string) {
  const root=projectDirById(projectId)
  if(!root) throw new Error('站位图所属项目不存在。')
  const file=await resolveAttachmentAsset(url,projectId,root)
  const handle=await fs.open(file,'r')
  try {
    const bytes=Buffer.alloc(16)
    const {bytesRead}=await handle.read(bytes,0,bytes.length,0)
    if(bytesRead<12 || !(bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a' || bytes.subarray(0,3).toString('hex')==='ffd8ff' ||
      bytes.toString('ascii',0,3)==='GIF' || (bytes.toString('ascii',0,4)==='RIFF' && bytes.toString('ascii',8,12)==='WEBP')))
      throw new Error('前镜的已交付文件不是可识别的本地图片。')
    if(bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a') {
      const size=(await handle.stat()).size, tail=Buffer.alloc(12)
      if(size<45 || bytes.toString('ascii',12,16)!=='IHDR' || (await handle.read(tail,0,12,size-12)).bytesRead!==12 ||
          tail.toString('hex')!=='0000000049454e44ae426082') throw new Error('前镜的 PNG 未完整写入，请等待交付完成。')
    }
  } finally { await handle.close() }
}

async function previousShot(projectId:string,nodes:CanvasNode[],target:CanvasNode,sourceId:string,canvasId:string,preferCurrentSource:boolean) {
  const sourceImage=boundImage(nodes,sourceId)
  assertBlockingContinuitySource(nodes,target.id,sourceId,canvasId)
  const result=sourceImage?.result as ImageResult | undefined
  if(preferCurrentSource && sourceImage && result?.type==='image' && result.id && result.url)
    return {image:sourceImage,result}
  if(sourceImage) {
    const adopted=await findAdoptedShotBase(projectId,canvasId,sourceId,sourceImage.id)
    if(adopted) {
      assertAdoptedShotHistory(sourceImage,adopted.result)
      return {image:sourceImage,result:adopted.result as ImageResult,adoptedDeliveryId:adopted.deliveryId}
    }
  }
  if(sourceImage && !result) return
  if(!sourceImage || result?.type!=='image' || !result.id || !result.url) throw new Error('指定前镜尚未出图，请选择已完成的站位图。')
  return {image:sourceImage,result}
}

export async function writeShotBlocking(gateway:ProjectGateway,projectId:string,canvasId:string,operations:ShotOperation[],
  validateFile: (projectId:string,url:string)=>Promise<void> = checkImageFile, options:{preferCurrentSource?:boolean;requireContinuity?:boolean;
    userModel?:(phase:ShotModelPhase,request:{modelKey?:string;vendor?:string})=>ShotModelIdentity} = {}) {
  const before=await gateway.readDoc(canvasId)
  if(before.capabilityCanvasId!==canvasId) throw new Error('目标画布与读取结果不一致。')
  const snapshot:CanvasSnapshot={...before,nodes:[...before.nodes]}
  const receipts:ShotReceipt[]=[]
  const deferredVideoSync: ReturnType<typeof deferredShotVideoReceipt>[] = []
  const seen=new Set<string>()
  for(const op of operations) {
    const assertWritable = (node: CanvasNode, message: string, protectResult = false) => {
      const receipt = shotWriteBlockedReceipt(node, canvasId, before.capabilitySceneName || canvasId, op.videoId)
      if (receipt) throw new ShotWriteBlockedError(message, receipt)
      if (protectResult && node.result) throw new Error(message)
    }
    if(seen.has(op.videoId)) throw new Error('一个批次中同一视频只能出现一次。')
    seen.add(op.videoId)
    const nodes=snapshot.nodes
    let image=boundImage(nodes,op.videoId)
    const videoIndex=nodes.findIndex(n=>n.id===op.videoId),video=nodes[videoIndex]
    const oldPrompt=video.prompt??'',oldLine=video.meta?.shotBlockingCueLine
    const managedLine=formatShotBlockingCue(op.cue)
    if(op.expectedVideoPromptVersion && op.expectedVideoPromptVersion!==canvasPromptVersion(oldPrompt)) throw new Error('视频提示词版本已变化，请重读后再同步。')
    if(op.previousLine!==undefined && op.previousLine!==oldLine && op.previousLine!==managedLine) throw new Error('传入的旧行与已保存的逐镜站位行不符，请重新读取。')
    const reuse='sourceVideoId' in op
    const deferReason = op.prompt || reuse ? shotCueWriteBlockReason(video) : undefined
    const needsMentions = Boolean(!image || op.endpoints || op.referenceMentions) && video.meta?.shotBlockingReferenceMentions !== true
    const needsEndpoints = op.endpoints && !equal(video.meta?.shotBlockingEndpoints, op.endpoints)
    const prompt=op.preserveVideoPrompt || deferReason ? oldPrompt : applyShotBlockingCue(oldPrompt,op.cue,typeof oldLine==='string'?oldLine:undefined,video.meta?.shotBlockingContinuity)
    if(!deferReason && !op.preserveVideoPrompt && (prompt!==oldPrompt || managedLine!==oldLine)) {
      assertWritable(video, '视频已锁定或仍有任务，无法同步站位文字。')
      const known = legacyShotDiagramRefs(oldPrompt)
      const previous=Array.isArray(video.meta?.shotBlockingDiagramRefs)?video.meta.shotBlockingDiagramRefs:[]
      nodes[videoIndex]={...video,prompt,meta:{...video.meta,shotBlockingCueLine:managedLine,
        ...(known.length&&{shotBlockingDiagramRefs:[...new Set([...previous,...known])]})}}
    }
    if(op.endpoints && needsEndpoints) {
      for(const id of [op.endpoints.startVideoId,op.endpoints.endVideoId]) if(id) assertBlockingVideo(nodes,id)
      if (!deferReason) {
        assertWritable(video, '视频节点已锁定或有未完成任务，无法修改站位连线。')
        const current=nodes[videoIndex]
        nodes[videoIndex]={...current,meta:{...current.meta,shotBlockingEndpoints:op.endpoints}}
      }
    }
    if (!deferReason && needsMentions) {
      assertWritable(video, '视频节点已锁定或有未完成任务，无法写入站位图引用。')
      const current=nodes[videoIndex]
      nodes[videoIndex]={...current,meta:{...current.meta,shotBlockingReferenceMentions:true}}
    }
    const drawingPrompt = op.prompt && !reuse
      ? shotBlockingDrawingPrompt(op.prompt, op.cue, image, op.baseVideoId || image?.meta?.blockingBaseImageNodeId ? 'end' : 'start') : op.prompt
    const sourceId=reuse?op.sourceVideoId:op.baseVideoId
    const origin = !reuse && !sourceId && op.prompt && (options.requireContinuity || op.newBlockingSpace)
      ? shotPlacementOrigin(nodes,op.videoId,op.newBlockingSpace) : {}
    const source=sourceId ? await previousShot(projectId,nodes,video,sourceId,canvasId,options.preferCurrentSource===true) : undefined
    const pending=sourceId && !source ? {mode:reuse?'reuse':'edit',sourceVideoId:sourceId} : undefined
    if(source) await validateFile(projectId,source.result.url)
    if(!image) {
      if(!reuse && !op.prompt) throw new Error('只修视频文字须有本镜原站位图节点。新建时请填写图稿。')
      image=createCanvasDraft({kind:'image',title:shotDrawingTitle(video,op.title),prompt:drawingPrompt??(reuse?boundImage(nodes,op.sourceVideoId)?.prompt:undefined),
        meta:{sceneDraftKey:shotBlockingDraftKey(op.videoId),blockingForVideoNodeId:op.videoId,stagingComposition:true}})
      image.categoryId=video.categoryId ?? 'shots'
      nodes.push(image)
      arrangeCanvasDrafts(snapshot, [image.id], video)
    }
    const imageIndex=nodes.indexOf(image)
    if(reuse && pending) {
      const stagedPrompt=op.prompt??image.prompt
      const meta={...image.meta,shotBlockingCue:op.cue,shotBlockingPending:pending}
      if (!equal(image.meta,meta) || stagedPrompt!==image.prompt) {
        assertWritable(image, '本镜站位图已锁定、已出图或正在生成。', true)
        nodes[imageIndex]={...image,prompt:stagedPrompt,meta}
      }
    } else if(reuse && source) {
      const sourceCue=shotBlockingResultCue(source.image,source.result,new Map(nodes.map(n=>[n.id,n])))
      const result=sourceCue ? {...source.result,shotBlockingCue:sourceCue} : source.result
      const link={canvasId,videoId:sourceId,imageNodeId:source.image.id,resultId:result.id}
      const current=image.result as ImageResult | undefined
      const same=!image.meta?.shotBlockingPending && equal(image.meta?.shotBlockingReuse,link) && current?.url===result.url && current?.id===result.id
      if(!same) {
        assertWritable(image, '目标站位图已锁定或仍有任务，无法复用。')
        if(current && !op.replace) throw new Error('本镜已有成图。确认替换请明确传 replace=true；原成图会保留在历史。')
        const history=[result,...(current?[current]:[]),...(Array.isArray(image.history)?image.history:[])]
        const historyIds=new Set<string>()
        const provenance=result.provenance as Record<string,unknown> | undefined
        const meta={...image.meta}
        delete meta.shotBlockingPending
        // Reuse supersedes an earlier edit setup. The previous paid result still has its full provenance in history.
        if(meta.blockingBaseImageNodeId) {
          delete meta.blockingBaseImageNodeId
          delete meta.blockingBaseResultId
          delete meta.blockingBaseAdoptedDeliveryId
          delete meta.referenceImageUrls
          delete meta.archetype
        }
        for(const field of ['imageWidth','imageHeight','imageAspectRatio','previewHeight']) {
          if(source.image.meta?.[field] !== undefined) meta[field]=source.image.meta[field]
          else delete meta[field]
        }
        const model=result.model??provenance?.modelKey??source.image.meta?.modelKey
        const vendor=provenance?.provider??source.image.meta?.modelVendor
        nodes[imageIndex]={...image,...(op.prompt && {prompt:op.prompt}),...(image.meta?.blockingBaseImageNodeId ? {references:[]} : {}),result,history:history.filter(item=>{
          if(!item?.id || historyIds.has(item.id)) return false
          historyIds.add(item.id)
          return true
        }),
          status:'success',error:undefined,progress:undefined,meta:{...meta,shotBlockingCue:op.cue,shotBlockingReuse:link,
            modelKey:model,modelAlias:model,modelVendor:vendor,vendor}}
      }
    } else if(!reuse && drawingPrompt) {
      const controls=op.params?generationModelControls(op.params,true):{}
      let vendor=op.vendor
      let modelKey=op.modelKey
      if(!image.result && !shotCueWriteBlockReason(image)) {
        const phase=sourceId || image.meta?.blockingBaseImageNodeId ? 'edit' : 'initial'
        const selected=options.userModel ? options.userModel(phase,op) :
          !modelKey && !image.meta?.modelKey && sourceId ? getShotBlockingModelPreferences().selected.edit : undefined
        if (selected) {modelKey=selected.modelKey;vendor=selected.vendor}
      }
      if(!vendor && modelKey) {
        const candidates=new Set(readCatalog().models.filter(m=>m.kind==='image' && m.enabled && m.modelKey===modelKey).map(m=>m.vendorKey))
        const previous=image.meta?.modelKey===modelKey ? image.meta?.modelVendor : source?.result.model===modelKey ? source?.image.meta?.modelVendor : undefined
        if(typeof previous==='string' && (!candidates.size || candidates.has(previous))) vendor=previous
        else if(candidates.size===1) vendor=[...candidates][0]
        else if(candidates.size>1) throw new Error('此模型存在多个供应商，请在逐镜站位草稿中同时指定 vendor 和 modelKey。')
      }
      const archetype=image.meta?.archetype && typeof image.meta.archetype==='object' ? image.meta.archetype : {}
      const meta:Record<string,unknown>={...image.meta,...origin,...controls,...(modelKey&&{modelKey,modelAlias:modelKey}),...(vendor&&{vendor,modelVendor:vendor}),shotBlockingCue:op.cue,
        ...(source&&{blockingBaseImageNodeId:source.image.id,blockingBaseResultId:source.result.id,referenceImageUrls:[source.result.url],
          ...((vendor??image.meta?.modelVendor)==='sixhome' && {archetype:{...archetype,id:'sixhome-image',modeId:'i2i'}})})}
      if (vendor && image.meta?.modelVendor && vendor!==image.meta.modelVendor && !(source && vendor==='sixhome')) delete meta.archetype
      if(source?.adoptedDeliveryId) meta.blockingBaseAdoptedDeliveryId=source.adoptedDeliveryId
      else if(source) delete meta.blockingBaseAdoptedDeliveryId
      if(pending) meta.shotBlockingPending=pending
      else if(source) delete meta.shotBlockingPending
      const refs=source?[source.result.url]:image.references
      if(!equal(image.meta,meta) || drawingPrompt!==image.prompt || !equal(image.references,refs)) {
        assertWritable(image, '站位图已出图、已锁定或有任务。仅修视频文字时请省略 prompt。', true)
        nodes[imageIndex]={...image,prompt:drawingPrompt,meta,references:refs}
      }
    }
    const needsCue = !op.preserveVideoPrompt && (managedLine !== oldLine ||
      (!oldPrompt.includes(managedLine) && !hasIntegratedBlocking(oldPrompt, video.meta?.shotBlockingContinuity)))
    if (deferReason && (needsCue || needsMentions || needsEndpoints)) {
      const draft = nodes[imageIndex]
      const previous = draft.meta?.shotBlockingDeferredVideoSync
      const intent = deferredShotVideoIntent(video, previous, op.cue, needsMentions, op.endpoints, op.preserveVideoPrompt)
      if (!equal(intent, previous)) {
        assertWritable(draft, '站位图已锁定或有未完成任务，无法保存待同步的站位信息。')
        nodes[imageIndex] = { ...draft, meta: { ...draft.meta, shotBlockingDeferredVideoSync: intent } }
      }
      deferredVideoSync.push(deferredShotVideoReceipt(video, draft.id, deferReason))
    }
    const current = nodes[imageIndex]
    if (sourceId && (current.meta?.shotBlockingNewSpace || current.meta?.shotBlockingFirstInScene)) {
      const meta = {...current.meta}
      delete meta.shotBlockingNewSpace
      delete meta.shotBlockingFirstInScene
      nodes[imageIndex] = {...current,meta}
    }
    receipts.push({videoId:op.videoId,imageNodeId:image.id,managedLine,videoPromptVersion:canvasPromptVersion(prompt),
      ...(source&&{sourceImageNodeId:source.image.id,sourceResultId:source.result.id})})
  }
  const stagedCues = new Map(operations.filter(op => !op.preserveVideoPrompt).map(op => [op.videoId, op.cue]))
  Object.assign(snapshot,materializeShotBlockingEdges(syncShotBlockingMentions(snapshot.nodes, {stagedCues}),snapshot.edges))
  for(const receipt of receipts) {
    const video=snapshot.nodes.find(n=>n.id===receipt.videoId)
    receipt.videoPromptVersion=canvasPromptVersion(video?.prompt ?? '')
  }
  const changed=!equal(snapshot.nodes,before.nodes) || !equal(snapshot.edges,before.edges)
  if(changed) await gateway.apply(snapshot,before,canvasId)
  else if(!equal((await gateway.readDoc(canvasId)).nodes,before.nodes)) throw new Error('画布已变化，请重新核对站位图。')
  const blockingPlan = stagedShotBlockingPlan(snapshot.nodes,new Set(operations.filter(op => op.prompt || 'sourceVideoId' in op).map(op => op.videoId)))
  return {targetCanvasId:canvasId,canvasId,scene:before.capabilitySceneName,changed,placed:receipts.map(r=>r.imageNodeId),drafts:receipts,
    ...(blockingPlan.length && {blockingPlan}), ...(deferredVideoSync.length && {deferredVideoSync})}
}
