import { archetypeIdForModel } from '../catalog/archetypeIdentity'
import { VIDEO_REFERENCE_MODES, type VideoReferenceMode } from '../catalog/archetypeVideoReferences.generated'
import { readCatalog } from '../catalog/catalogStore'
import { syncedSixhomeModel } from '../catalog/sixhomeModels'
import { SIXHOME_ARCHETYPE_ID, SIXHOME_MODELS } from '../catalog/sixhomeContract'

type Fields=Record<string,unknown>
const dict=(v:unknown):Fields=>v && typeof v==='object' && !Array.isArray(v)?v as Fields:{}
const stringUrls=(v:unknown):string[]=>Array.isArray(v)?v.flatMap(stringUrls):typeof v==='string' && v.trim()?[v]:[]
const unique=(urls:string[])=>[...new Set(urls)]
const standard:Record<string,string[]>={image_ref:['referenceImages','referenceImageUrls','reference_image_urls','reference_images'],
  video_ref:['referenceVideoUrls','reference_video_urls'],audio_ref:['referenceAudioUrls','reference_audio_urls'],
  source_video:['sourceVideoUrl','source_video_url','video_url']}
const roles:Record<string,string>={image_ref:'reference_image',video_ref:'reference_video',audio_ref:'reference_audio'}

export function shotVideoReferenceMode(vendor:string,modelKey:string,meta:Fields|undefined,params:Fields,requestedKind?:string){
  const catalog=readCatalog().models.find(m=>m.vendorKey===vendor && m.modelKey===modelKey && m.kind==='video')
  const selected=dict(params.archetype??(meta?.modelKey===modelKey?meta?.archetype:undefined))
  const catalogId=dict(catalog?.meta).archetypeId
  const id=vendor==='sixhome'?(syncedSixhomeModel(modelKey,catalog?.meta)?.kind==='video' || SIXHOME_MODELS.some(m=>m.modelKey===modelKey)?SIXHOME_ARCHETYPE_ID:null):
    typeof catalogId==='string'?catalogId:archetypeIdForModel(modelKey,catalog?.modelAlias)
  const list=id?VIDEO_REFERENCE_MODES[id]:undefined
  const mode=selected.modeId?list?.find(m=>m.id===selected.modeId && (!selected.id || selected.id===id)):
    list?.find(m=>m.slots.some(s=>s.kind==='video_ref' || s.kind==='audio_ref') && !m.slots.some(s=>s.kind==='source_video'))??list?.[0]
  if (!mode || (requestedKind && requestedKind!==mode.kind)) throw new Error('所选视频模型或当前模式不能把 @站位图作为普通图片参考。请选择支持图片参考的模型和参考模式；首尾帧无法替代。')
  return mode
}

function wireUrls(input:Fields,key:string,kind:string,mode:VideoReferenceMode){
  const rows=input[key]
  const values=Array.isArray(rows)?rows.flatMap(v=>typeof v==='object'?stringUrls(dict(v).url??dict(dict(v).image_url).url??dict(dict(v).video_url).url??dict(dict(v).audio_url).url):stringUrls(v)):stringUrls(rows)
  const combined=mode.combine?input[mode.combine]:undefined
  return [...values,...(Array.isArray(combined)?combined.filter(v=>v?.role===roles[kind]).flatMap(v=>stringUrls(v.url)):[])]
}

/** Keep the baseline numbering while protecting implicit diagrams. Programmatic reference arrays override saved node slots. */
export function videoReferenceFields(mode:VideoReferenceMode,extras:Fields,meta:Fields|undefined){
  const wire=dict(extras.archetypeInput)
  const frameKey=/^(?:(?:first|last|start|end)_?frame(?:_?(?:image|ref|reference))?(?:_?urls?)?|volcengine_(?:first|last)(?:_role)?_image_content)$/i
  const hasFrame=(v:unknown):boolean=>Array.isArray(v)?v.some(hasFrame):!!v && typeof v==='object' &&
    (['first_frame','last_frame','start_frame','end_frame'].includes(String(dict(v).role)) ||
    Object.entries(dict(v)).some(([key,item])=>frameKey.test(key) && !!item && (!Array.isArray(item) || item.length>0) || hasFrame(item)))
  if(hasFrame(extras)) throw new Error('当前普通图片参考模式不能同时发送首尾帧和 @站位图，请保留需要的模式后再生成。')
  const read=(kind:string)=>{
    const slot=mode.slots.find(s=>s.kind===kind)
    return unique([...(slot?wireUrls(wire,slot.key,kind,mode):[]),...(slot?wireUrls(extras,slot.key,kind,mode):[]),
      ...standard[kind].flatMap(key=>stringUrls(extras[key]??meta?.[key]))])
  }
  const images=read('image_ref'),videos=read('video_ref'),audios=read('audio_ref')
  return {...extras,referenceImages:images,referenceImageUrls:images,
    ...(videos.length && {referenceVideoUrls:videos}),...(audios.length && {referenceAudioUrls:audios})}
}

/** Write the selected mode's actual provider field, including providers that require role-tagged content. */
export function videoReferenceWire(mode:VideoReferenceMode,extras:Fields,meta?:Fields) {
  const wire:Fields={...dict(extras.archetypeInput),...mode.fixed,...(mode.model && {model:mode.model})}
  const combined:{url:string;role:string}[]=[]
  for(const [kind,keys] of Object.entries(standard)){
    const slot=mode.slots.find(s=>s.kind===kind)
    const urls=kind==='image_ref'?stringUrls(extras.referenceImages):unique([
      ...(slot?wireUrls(wire,slot.key,kind,mode):[]),...(slot?wireUrls(extras,slot.key,kind,mode):[]),
      ...keys.flatMap(k=>stringUrls(extras[k]??meta?.[k]))])
    if(!urls.length && !slot?.min) continue
    if(!slot || urls.length<slot.min || urls.length>slot.max)
      throw new Error('当前视频参考模式无法同时容纳已选素材和 @站位图，请调整参考素材或选择支持更多素材的模式。')
    const role=slot.role??roles[kind]
    if(mode.combine) combined.push(...urls.map(url=>({url,role})))
    else if(slot.key.startsWith('volcengine_') && slot.key.endsWith('_contents')) {
      const type=kind==='audio_ref'?'audio_url':kind==='video_ref'?'video_url':'image_url'
      wire[slot.key]=urls.map(url=>({type,[type]:{url},role}))
    } else wire[slot.key]=kind==='source_video' && slot.key==='video_url'?urls[0]:urls
  }
  if(mode.combine) wire[mode.combine]=combined
  return {...extras,archetypeInput:wire}
}
