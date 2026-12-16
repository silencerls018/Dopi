import { videoAssetReferenceRange } from './assetReferenceName'
import { decodePromptMentionUrl } from './drama/cardReference'
import { isBoundShotBlockingImage, shotBlockingLinksForCanvas, shotBlockingSourceTitle, type ShotBlockingLink } from './shotBlockingLinks'
import { describeShotBlockingImage } from './shotBlockingDescription'
import { shotBlockingResultCue, submittedShotBlockingColors } from './shotBlockingResultCue'
import { formatShotBlockingCue } from './shotBlockingDraft'
import { isDeferredShotDrawing, resumeDeferredShotBlocking } from './shotBlockingDeferredSync'

type MentionNode = { id:string; kind:string; title?:string; prompt?:string; meta?:Record<string,unknown>; result?:unknown; history?:unknown; references?:unknown; locked?:boolean }
type Role = 'start' | 'end' | 'both' | 'moment'
export type ShotBlockingMentionRow = { role:Role; imageId:string; title:string; sourceTitle?:string; url:string; resultId:string; legend?:string; colorCaption?:string; description?:string }
const labels: Record<Role,string> = {start:'起始站位图',end:'结束站位图',both:'起止站位图',moment:'镜中站位图'}
const physicalUrl = (value:unknown):value is string => typeof value==='string' && /^(?:oxlyc-local:\/\/asset\/|https?:\/\/|file:\/\/)/iu.test(value)
const legacyReferenceNote = '（仅供人物位置参考）'
export const shotDiagramMarkerInstruction = '图中的人物线色、姓名、手绘线条和箭头均为辅助标记，不属于真实场景，最终视频中不得出现。'
const diagramCaptionNote = '这张图片只用于说明人物站位。' + shotDiagramMarkerInstruction + '角色沿用原造型。'

export function withShotDiagramSpatialInstruction(prompt:string):string {
  if (prompt.includes(shotDiagramMarkerInstruction)) return prompt
  const nl=prompt.includes('\r\n')?'\r\n':'\n'
  return prompt+(prompt && !prompt.endsWith('\n')?nl:'')+'站位参考图只用于说明人物位置、朝向与走位。'+shotDiagramMarkerInstruction+'角色沿用原造型。'
}

export function explicitShotDiagramReferences(prompt:string, known?:ReadonlySet<string>) {
  const range=videoAssetReferenceRange(prompt)
  const selected:{url:string; role?:Role}[]=[]
  if (!range) return selected
  for (const line of prompt.slice(range.start,range.end).split(/\r?\n/u)) {
    for (const token of line.matchAll(/@\[asset:([^\]\r\n]+)\]/gu)) {
      const url=decodePromptMentionUrl(token[1])
      if (!physicalUrl(url) || (known && !known.has(url))) continue
      const label=line.slice(0,token.index).trimEnd().replace(/[：:]$/u,'').trim()
      const role=(Object.keys(labels) as Role[]).find(key=>labels[key]===label)
      selected.push({url,role})
    }
  }
  return selected
}

export function explicitShotDiagramReferenceUrls(prompt:string, knownDiagramUrls:readonly string[]):string[] {
  return [...new Set(explicitShotDiagramReferences(prompt,new Set(knownDiagramUrls)).map(ref=>ref.url))]
}

function imageResult(value:unknown):value is {type:'image';id:string;url:string} {
  if (!value || typeof value!=='object') return false
  const result=value as Record<string,unknown>
  return result.type==='image' && typeof result.id==='string' && physicalUrl(result.url)
}

function endpointResult(image:MentionNode, ownImage?:MentionNode) {
  if (image.id!==ownImage?.meta?.blockingBaseImageNodeId || typeof ownImage.meta.blockingBaseResultId!=='string')
    return imageResult(image.result) ? image.result : undefined
  const pinnedId = ownImage.meta.blockingBaseResultId
  const history = [image.result,...(Array.isArray(image.history) ? image.history : [])]
  const selected = history.find(item=>imageResult(item) && item.id===pinnedId)
  if (imageResult(selected)) return selected
  if (Array.isArray(ownImage.references) && physicalUrl(ownImage.references[0]))
    return {type:'image' as const,id:pinnedId,url:ownImage.references[0]}
}

/** The endpoint plan still describes the scene when a user removes one of its files from the model inputs. */
export function selectedShotBlockingLink(video:MentionNode, link:ShotBlockingLink, byId:Map<string,MentionNode>, ownImage?:MentionNode):ShotBlockingLink {
  const removed = video.meta?.shotBlockingRemovedReferenceUrls
  if (!Array.isArray(removed) || !removed.length) return link
  const included = (id?:string) => {
    const image = id ? byId.get(id) : undefined
    const result = image && endpointResult(image,ownImage)
    return result && removed.includes(result.url) ? undefined : id
  }
  return {...link, startImageId:included(link.startImageId), endImageId:included(link.endImageId), momentImageId:included(link.momentImageId)}
}

function fileRow(image:MentionNode,result:{id:string;url:string},role:Role,title:string|undefined,byId:Map<string,MentionNode>,ownImage?:MentionNode):ShotBlockingMentionRow {
  const cue=shotBlockingResultCue(image,result,byId)
  const own=image.id===ownImage?.id
  const edited=!own && !!image.meta?.blockingBaseImageNodeId && result===image.result
  const colors=cue?.actors ?? submittedShotBlockingColors(image,result,byId)
  const legend=colors?.map(actor=>actor.color+'＝'+actor.name).join('、')
  const colorCaption=!cue && colors?.map(actor=>actor.name+'（'+actor.color+'线）').join('、')
  const scope=own && (role==='both' || role==='moment') && cue?.appliesTo ? cue.appliesTo+'。' : ''
  const sourceTitle=image.title || '站位'
  return {role,imageId:image.id,title:title || sourceTitle,sourceTitle,url:result.url,resultId:result.id,
    ...(legend && {legend}),...(colorCaption && {colorCaption:colorCaption+'。'}),
    ...(cue && {description:scope+describeShotBlockingImage(cue,role==='both' && !own?'start':role,edited)})}
}

export function rowsForLink(link:ShotBlockingLink, byId:Map<string,MentionNode>, ownImage?:MentionNode) {
  const rows:ShotBlockingMentionRow[]=[]
  function add(role:Role,id?:string,title?:string) {
    const image=id ? byId.get(id) : undefined
    if (!image) return
    const result=endpointResult(image,ownImage)
    if (!result) return
    const existing=rows.find(row=>row.url===result.url)
    if (existing) {
      if (existing.role==='start' && role==='end') {
        existing.role='both'
        if (existing.imageId===image.id) Object.assign(existing,fileRow(image,result,'both',title,byId,ownImage))
      }
      return
    }
    rows.push(fileRow(image,result,role,title,byId,ownImage))
  }
  add('start',link.startImageId,link.startImageTitle)
  add('end',link.endImageId,link.endImageTitle)
  add('moment',link.momentImageId,link.momentImageTitle)
  return rows
}

/** Recover caption evidence for explicitly pinned earlier versions of the assigned drawings. */
function previousFileRows(prompt:string, link:ShotBlockingLink, byId:Map<string,MentionNode>, own?:MentionNode, includeFormerSources=false) {
  const pins=explicitShotDiagramReferences(prompt)
  if (!pins.length) return []
  const sources=new Map<string,{role:Role;title?:string}>()
  if (link.startImageId) sources.set(link.startImageId,{role:'start',title:link.startImageTitle})
  if (link.endImageId) sources.set(link.endImageId,{role:link.endImageId===link.startImageId?'both':'end',title:link.endImageTitle})
  if (link.momentImageId) sources.set(link.momentImageId,{role:'moment',title:link.momentImageTitle})
  const rows:ShotBlockingMentionRow[]=[]
  function addFiles(image:MentionNode,refs:typeof pins,assigned?:{role:Role;title?:string}) {
    const files=[image.result,...(Array.isArray(image.history)?image.history:[])].filter(imageResult)
    const title=assigned?.title || shotBlockingSourceTitle(image,byId.get(String(image.meta?.blockingForVideoNodeId)))
    for (const ref of refs) {
      const role=ref.role || assigned?.role
      const file=files.find(item=>item.url===ref.url)
      if (file && role && !rows.some(row=>row.url===ref.url && row.role===role))
        rows.push(fileRow(image,file,role,title,byId,own))
    }
  }
  for (const [id,source] of sources) {
    const image=byId.get(id)
    if (image) addFiles(image,pins,source)
  }
  // Changing an assigned endpoint can leave a generated line from a different drawing in the same document.
  const unmatched=includeFormerSources ? pins.filter(pin=>pin.role && !rows.some(row=>row.url===pin.url)) : []
  if (unmatched.length) for (const image of byId.values())
    if (!sources.has(image.id) && isBoundShotBlockingImage(image)) addFiles(image,unmatched)
  return rows
}

export function shotBlockingMentionRows(video:MentionNode,nodes:readonly MentionNode[],
  link=shotBlockingLinksForCanvas(nodes).find(item=>item.videoId===video.id),sent?:{prompt:string;urls:readonly string[]}):ShotBlockingMentionRow[] {
  if (!link) return []
  const byId=new Map(nodes.map(n=>[n.id,n]))
  const own=nodes.find(n=>isBoundShotBlockingImage(n) && n.meta?.blockingForVideoNodeId===video.id)
  const rows=rowsForLink(selectedShotBlockingLink(video,link,byId,own),byId,own)
  if (!sent) return rows
  const available=new Set(rows.map(row=>row.url))
  const prior=previousFileRows(sent.prompt,link,byId,own)
  return [...rows,...prior.filter(row=>!available.has(row.url))].filter(row=>sent.urls.includes(row.url))
}

const diagramLine=/\r?\n[ \t]*(?:起始|结束|起止|镜中)站位图：@\[asset:[^\]\r\n]+\][^\r\n]*/gu
const managedMissingLine=/\r?\n(?:起始|结束|起止)站位（待补参考图）：[^\r\n]*(?=\r?$)/gmu
export function missingShotBlockingEndpointLine(video: {meta?:Record<string,unknown>}): string {
  const endpoints=video.meta?.shotBlockingEndpoints as {startVideoId?:unknown;endVideoId?:unknown;note?:string} | undefined
  if (!endpoints || typeof endpoints.note!=='string') return ''
  const note=endpoints.note.trim().replace(/\s+/gu,' ')
  const phase=endpoints.startVideoId===null ? (endpoints.endVideoId===null ? '起止':'起始') : endpoints.endVideoId===null ? '结束':''
  return phase && note ? phase+'站位（待补参考图）：'+note : ''
}
function captionWithDetails(row:ShotBlockingMentionRow, details:string, note:string) {
  return labels[row.role]+'：@[asset:'+encodeURIComponent(row.url)+'] '+details+note
}

export function shotBlockingMentionLine(row:ShotBlockingMentionRow, legacy = false) {
  return legacy ? captionWithDetails(row,row.title+(row.legend?'，'+row.legend:''),legacyReferenceNote)
    : captionWithDetails(row,row.description || row.colorCaption || '',diagramCaptionNote)
}

/** Only an exact machine-written caption ties an editable line to the generated file. */
function generatedCaptions(rows:readonly ShotBlockingMentionRow[]) {
  const upgrades=new Map<string,string>()
  for (const row of rows) {
    const line=shotBlockingMentionLine(row)
    upgrades.set(line,line)
    upgrades.set(captionWithDetails(row,row.description || row.colorCaption || '',legacyReferenceNote),line)
    for (const title of new Set([row.title,row.sourceTitle || row.title])) {
      const old={...row,title}
      upgrades.set(captionWithDetails(old,title,legacyReferenceNote),line)
      upgrades.set(shotBlockingMentionLine(old,true),line)
      if (row.description) upgrades.set(captionWithDetails(old,title+'。'+row.description,legacyReferenceNote),line)
    }
  }
  return upgrades
}

export function upgradeShotBlockingMentionSection(section:string, rows:readonly ShotBlockingMentionRow[]) {
  const generated=generatedCaptions(rows)
  for (const row of rows) if (row.description || row.colorCaption)
    generated.set('@[asset:'+encodeURIComponent(row.url)+']',shotBlockingMentionLine(row))
  return section.replace(/[^\r\n]+/gu,line=>generated.get(line) ?? line)
}

/** Called by the reference thumbnail's remove action. Cutting an edge alone leaves authored @ selections intact. */
export function shotBlockingReferenceRemoval(video:MentionNode,nodes:readonly MentionNode[],url:string) {
  if (!video.meta?.shotBlockingReferenceMentions && !video.meta?.shotBlockingEndpoints) return
  const row=shotBlockingMentionRows(video,nodes).find(r=>r.url===url)
  if (!row) return
  const before=video.prompt ?? ''
  const range=videoAssetReferenceRange(before)
  const generated=generatedCaptions([row])
  const prompt=range ? before.slice(0,range.start) + before.slice(range.start,range.end).replace(diagramLine,
    line=>generated.has(line.trim()) ? '' : line) + before.slice(range.end) : before
  const removed=Array.isArray(video.meta.shotBlockingRemovedReferenceUrls) ? video.meta.shotBlockingRemovedReferenceUrls : []
  return {prompt,meta:{...video.meta,shotBlockingRemovedReferenceUrls:[...new Set([...removed,url])]}}
}
export function promptWithShotBlockingMentions(prompt:string,rows:readonly ShotBlockingMentionRow[],missingLine?:string,previousRows:readonly ShotBlockingMentionRow[]=[]):string {
  const nl=prompt.includes('\r\n')?'\r\n':'\n'
  const range=videoAssetReferenceRange(prompt)
  if (!range) {
    const lines=rows.map(row=>shotBlockingMentionLine(row))
    if (missingLine) lines.push(missingLine)
    return lines.length ? prompt+(prompt && !prompt.endsWith('\n')?nl:'')+'[素材引用]'+nl+lines.join(nl) : prompt
  }
  const start=prompt[range.start-1]==='\r' ? range.start-1 : range.start
  const section=upgradeShotBlockingMentionSection(prompt.slice(start,range.end),rows)
  // Include a managed line's leading newline so repeated writes preserve all authored spacing.
  const generated=generatedCaptions([...rows,...previousRows])
  const cleaned=section.replace(diagramLine,line=>generated.has(line.trim()) ? '' : line).replace(managedMissingLine,'')
  const pinned=new Set(explicitShotDiagramReferenceUrls('[素材引用]'+cleaned,rows.map(row=>row.url)))
  const lines=rows.filter(row=>!pinned.has(row.url)).map(row=>shotBlockingMentionLine(row))
  if (missingLine) lines.push(missingLine)
  const insertAt=cleaned.trimEnd().length
  return prompt.slice(0,start)+cleaned.slice(0,insertAt)+(lines.length?nl+lines.join(nl):'')+cleaned.slice(insertAt)+prompt.slice(range.end)
}

export function syncShotBlockingMentions<T extends MentionNode>(nodes:T[], options:{upgradeExistingOnly?:boolean}={}):T[] {
  const deferred = resumeDeferredShotBlocking(nodes)
  nodes = deferred.nodes
  if (!nodes.some(n=>n.kind==='video' && n.meta?.shotBlockingReferenceMentions===true && !n.locked)) return nodes
  const byId=new Map(nodes.map(n=>[n.id,n]))
  const links=new Map(shotBlockingLinksForCanvas(nodes).map(link=>[link.videoId,link]))
  const owned=new Map(nodes.filter(isBoundShotBlockingImage).map(n=>[n.meta?.blockingForVideoNodeId,n]))
  let changed=false
  const updated=nodes.map(node=>{
    const link=links.get(node.id)
    if (!link || node.locked || node.meta?.shotBlockingReferenceMentions!==true) return node
    const before=node.prompt || ''
    const image=owned.get(node.id)
    if (image && isDeferredShotDrawing(image)) return node
    const rows=rowsForLink(selectedShotBlockingLink(node,link,byId,image),byId,image)
    let prompt:string
    if (options.upgradeExistingOnly && !deferred.resumed.has(node.id)) {
      const range=videoAssetReferenceRange(before)
      if (!range) return node
      const original=before.slice(range.start,range.end)
      let updated=upgradeShotBlockingMentionSection(original,rows)
      const missing=missingShotBlockingEndpointLine(node)
      if (original!==updated && missing && !updated.includes('站位（待补参考图）')) {
        const at=updated.trimEnd().length
        updated=updated.slice(0,at)+(before.includes('\r\n')?'\r\n':'\n')+missing+updated.slice(at)
      }
      prompt=before.slice(0,range.start)+updated+before.slice(range.end)
    } else prompt=promptWithShotBlockingMentions(before,rows,missingShotBlockingEndpointLine(node),previousFileRows(before,link,byId,image,true))
    // The original per-shot paragraph predates file captions. Replace it only if the same file
    // already describes this shot (and its moves) and the user has left the generated text intact.
    const own=owned.get(node.id)
    const ownRow=rows.find(row=>row.imageId===own?.id && (row.role==='moment' || row.role==='both'))
    const saved=node.meta?.shotBlockingCueLine
    if (own && ownRow?.description && rows.every(row=>row.description) && typeof saved==='string' && prompt.includes(shotBlockingMentionLine(ownRow))) {
      const cue=shotBlockingResultCue(own,{id:ownRow.resultId,url:ownRow.url},byId)
      if (cue && (!cue.appliesTo || ownRow.description.includes(cue.appliesTo)) && saved===formatShotBlockingCue(cue)) {
        const range=videoAssetReferenceRange(prompt)
        if (range) {
          const section=prompt.slice(range.start,range.end).replace(/\r?\n[^\r\n]*/gu,line=>line.trimStart()===saved ? '' : line)
          prompt=prompt.slice(0,range.start)+section+prompt.slice(range.end)
        }
      }
    }
    if (prompt===(node.prompt || '')) return node
    changed=true
    return {...node,prompt}
  })
  return changed ? updated : nodes
}
