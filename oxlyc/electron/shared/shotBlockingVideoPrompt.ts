import { formatShotBlockingCue, type ShotBlockingCue } from './shotBlockingDraft'
import { hasAssignedShotBlockingReferences, shotBlockingLinksForCanvas } from './shotBlockingLinks'
import { applyBlockingReference } from './blockingShot'
import { videoAssetReferenceRange } from './assetReferenceName'
import { explicitShotDiagramReferenceUrls, shotBlockingMentionLine, shotBlockingMentionRows, upgradeShotBlockingMentionSection, withShotDiagramSpatialInstruction, type ShotBlockingMentionRow } from './shotBlockingMentions'
import { shotBlockingResultCue } from './shotBlockingResultCue'

type Node = Parameters<typeof shotBlockingMentionRows>[0]
const text = (value:unknown) => typeof value==='string' ? value.trim().replace(/\s+/gu,' ') : ''

function cueOf(node?:Node):ShotBlockingCue | undefined {
  const raw=node?.meta?.shotBlockingCue as Partial<ShotBlockingCue> | undefined
  if (!raw || !Array.isArray(raw.actors)) return
  const actors=raw.actors.map(a=>({name:text(a?.name),color:text(a?.color),position:text(a?.position),
    facing:text(a?.facing),endPosition:text(a?.endPosition)}))
  if (actors.some(a=>!a.name || !a.color || !a.position)) return
  return {actors,appliesTo:text(raw.appliesTo)}
}

function describe(cue:ShotBlockingCue,point:'start'|'end'|'same'|'moment') {
  if(!cue.actors.length) return '无人入画。'
  return cue.actors.map(a=>{
    const position=point==='end' && a.endPosition ? a.endPosition : a.position
    const movement=(point==='same' || point==='moment') && a.endPosition && a.endPosition!==a.position ? '，移至'+a.endPosition : ''
    return a.name+'（线色：'+a.color+'）位于'+position+(a.facing?'，面向'+a.facing:'')+movement
  }).join('；')+'。'
}

/** Upgrade known generated lines, preserve authored pins and describe edge-only references beside their actual file. */
function pairReferenceFiles(prompt:string,rows:ShotBlockingMentionRow[]) {
  if (!rows.length) return prompt
  const eol=prompt.includes('\r\n') ? '\r\n' : '\n'
  const range=videoAssetReferenceRange(prompt)
  if (!range) return prompt+eol+'[素材引用]'+eol+rows.map(row=>shotBlockingMentionLine(row)).join(eol)
  const start=prompt[range.start-1]==='\r' ? range.start-1 : range.start
  const section=prompt.slice(start,range.end)
  const pinned=new Set(explicitShotDiagramReferenceUrls(prompt,rows.map(row=>row.url)))
  const upgraded=upgradeShotBlockingMentionSection(section,rows)
  const missing=rows.filter(row=>!pinned.has(row.url))
  const at=upgraded.trimEnd().length
  const added=missing.map(row=>eol+shotBlockingMentionLine(row)).join('')
  return prompt.slice(0,start)+upgraded.slice(0,at)+added+upgraded.slice(at)+prompt.slice(range.end)
}

/** Project shot relations into the sent text. The editable document and the provider's media slots stay independent. */
export function videoPromptWithBlockingEndpoints(prompt:string,video:Node,nodes:readonly Node[],sentDiagramUrls:readonly string[] = []) {
  if(video.kind!=='video' || !prompt.trim()) return prompt
  const saved=video.meta?.shotBlockingCueLine
  const savedLine=typeof saved==='string' && saved.startsWith('本镜站位（逐镜线稿）：') ? saved : undefined
  if (!sentDiagramUrls.length && !hasAssignedShotBlockingReferences(video)) {
    // Old text-only assignments stored the selected paragraph on the shot, without endpoint metadata.
    const section=savedLine && videoAssetReferenceRange(prompt)
    if (!section || !prompt.slice(section.start,section.end).split(/\r?\n/u).some(line=>line.trim()===savedLine)) return prompt
  }
  const link=shotBlockingLinksForCanvas(nodes).find(l=>l.videoId===video.id)
  if(!link) return prompt
  const eol=prompt.includes('\r\n')?'\r\n':'\n'
  const own=nodes.find(n=>n.meta?.sceneDraftKey==='shot-blocking:'+video.id && n.meta.blockingForVideoNodeId===video.id)
  const oldLines=new Set<string>()
  if(savedLine) oldLines.add(savedLine)
  const ownCue=cueOf(own)
  if(ownCue) {
    try {oldLines.add(formatShotBlockingCue(ownCue))} catch { /* Retain independently edited source text. */ }
  }
  let body=applyBlockingReference(prompt,'')
  const rows=sentDiagramUrls.length ? shotBlockingMentionRows(video,nodes,link,{prompt:body,urls:sentDiagramUrls}) : []
  const range=videoAssetReferenceRange(body)
  if (range && oldLines.size && (!sentDiagramUrls.length || rows.some(row=>row.description && row.imageId===own?.id && (row.role==='both' || row.role==='moment')))) {
    const section=body.slice(range.start,range.end).replace(/\r?\n[^\r\n]+/gu,line=>oldLines.has(line.trim())?'':line)
    body=body.slice(0,range.start)+section+body.slice(range.end)
  }
  if (sentDiagramUrls.length) {
    let paired=pairReferenceFiles(body,rows)
    const note=text(link.note)
    if (note && !paired.includes(note)) paired+=eol+'接戏说明：'+note
    return withShotDiagramSpatialInstruction(paired)
  }
  // Text-only legacy shots can still pin a source version that differs from the card's current drawing.
  function endpointCue(imageId?:string) {
    const image=nodes.find(n=>n.id===imageId)
    const pinned=own?.meta?.blockingBaseResultId
    if (image && imageId===own?.meta?.blockingBaseImageNodeId && typeof pinned==='string') {
      const files=[image.result,...(Array.isArray(image.history) ? image.history : [])]
      const selected=files.find(file=>file?.type==='image' && file.id===pinned && typeof file.url==='string')
      return selected ? shotBlockingResultCue(image,selected) : undefined
    }
    return cueOf(image)
  }
  const start=endpointCue(link.startImageId),end=endpointCue(link.endImageId),moment=endpointCue(link.momentImageId)
  const lines:string[]=[]
  if(start && link.startImageId===link.endImageId) lines.push('起止站位（同图）：'+describe(start,'same'))
  else {
    if(start) lines.push('起始站位：'+describe(start,'start'))
    if(end) lines.push('结束站位：'+describe(end,'end'))
  }
  if(moment) lines.push('镜中站位'+(moment.appliesTo?'（'+moment.appliesTo+'）':'')+'：'+describe(moment,'moment'))
  if(text(link.note)) lines.push('接戏说明：'+text(link.note))
  if(!lines.length) return prompt
  if(start || end || moment) lines.push('线色用于区分人物。成片沿用角色原造型，不显示线稿、姓名、色标或箭头。')
  const block=lines.join(eol)
  return body.endsWith(block)?body:body+eol+eol+block
}
