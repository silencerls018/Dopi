import { blockingEditLineArtPrompt, blockingLineArtPrompt } from './blockingLineArt'
import { shotBlockingCue } from './sceneCanvasTool'
import type { ShotBlockingCue } from './shotBlockingDraft'

type Image = { prompt?:string; result?:unknown; history?:unknown; meta?:Record<string,unknown> }
type FileIdentity = { id:string; url:string }
type SavedFile = Partial<FileIdentity> & {
  type?:string
  shotBlockingCue?:unknown
  provenance?:{ prompt?:string; params?:{ extras?:{shotBlockingCue?:unknown} } }
}

export function snapshotShotBlockingCue(image:Image):ShotBlockingCue | undefined {
  const videoId=image.meta?.blockingForVideoNodeId
  if (typeof videoId!=='string' || image.meta?.sceneDraftKey!=='shot-blocking:'+videoId) return
  return shotBlockingCue.safeParse(image.meta.shotBlockingCue).data
}

function matchingFiles(image:Image,result:FileIdentity) {
  const primary=image.result as SavedFile | undefined
  return [primary,...(Array.isArray(image.history)?image.history:[])]
    .filter((file):file is SavedFile=>file?.type==='image' && file.id===result.id && file.url===result.url)
}

function cueOnCard(image:Image, result:FileIdentity):ShotBlockingCue | undefined {
  const primary=image.result as SavedFile | undefined
  const candidates=matchingFiles(image,result)
  for (const file of candidates) {
    const cue=shotBlockingCue.safeParse(file.shotBlockingCue ?? file.provenance?.params?.extras?.shotBlockingCue)
    if (cue.success) return cue.data
  }
  // Older direct deliveries captured the submitted drawing prompt, before structured snapshots existed.
  // Only use a legacy draft for its still-selected original file, when its exact submitted text agrees.
  if (!primary || !candidates.includes(primary) || image.meta?.shotBlockingReuse) return
  const draft=image.prompt?.trim(), submitted=primary.provenance?.prompt
  if (draft && submitted && (submitted===draft || submitted===blockingLineArtPrompt(draft) || submitted===blockingEditLineArtPrompt(draft)))
    return snapshotShotBlockingCue(image)
}

/** Captions belong to the exact file. Older reused cards may point to its original owner. */
function readFileDetail<T>(image:Image,result:FileIdentity,byId:ReadonlyMap<string,Image>|undefined,read:(card:Image,file:FileIdentity)=>T|undefined):T|undefined {
  const visited=new Set<Image>()
  let source:Image | undefined=image
  while (source && !visited.has(source)) {
    visited.add(source)
    const detail=read(source,result)
    if (detail) return detail
    const reuse=source.meta?.shotBlockingReuse as {imageNodeId?:unknown;resultId?:unknown} | undefined
    const primary=source.result as SavedFile | undefined
    if (primary?.id!==result.id || primary.url!==result.url || reuse?.resultId!==result.id || typeof reuse.imageNodeId!=='string') return
    source=byId?.get(reuse.imageNodeId)
  }
}

export function shotBlockingResultCue(image:Image, result:FileIdentity, byId?:ReadonlyMap<string,Image>):ShotBlockingCue | undefined {
  return readFileDetail(image,result,byId,cueOnCard)
}

/** Older drawings can carry an explicit cast legend in their original submission, without verified position data. */
export function submittedShotBlockingColors(image:Image,result:FileIdentity,byId?:ReadonlyMap<string,Image>) {
  return readFileDetail(image,result,byId,(card,file)=>{
    const cast=new Map<string,string>()
    const namesByColor=new Map<string,string>()
    for (const saved of matchingFiles(card,file)) {
      const prompt=saved.provenance?.prompt
      if (typeof prompt!=='string') continue
      // Only a labeled cast entry such as “叶青（靛蓝线）坐在…” identifies a person and their line color.
      for (const line of prompt.split(/[\r\n；;]/u)) {
        const entry=/^([\p{L}\p{N}][\p{L}\p{N} .·'’-]{0,63})[（(]([^()（）\s]{1,24})线[）)]\s*(?=坐|站|位于|在|蹲|跪|靠|倚|躺|面朝|面向|背对|朝向|正对|从|沿|走|停)/u.exec(line.trim())
        if (!entry) continue
        const [,rawName,color]=entry
        if (!/(?:[色红黄蓝绿青紫橙黑灰白褐金银棕粉靛绯绛赭黛]|^#[\da-f]{6})$/iu.test(color)) continue
        const name=rawName.trim()
        if ((cast.has(name) && cast.get(name)!==color) || (namesByColor.has(color) && namesByColor.get(color)!==name)) return
        cast.set(name,color)
        namesByColor.set(color,name)
      }
    }
    if (cast.size) return [...cast].map(([name,color])=>({name,color}))
  })
}
