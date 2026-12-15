import { expect, it } from 'vitest'
import { blockingEditLineArtPrompt, blockingLineArtPrompt } from './blockingLineArt'
import { shotBlockingResultCue, snapshotShotBlockingCue, submittedShotBlockingColors } from './shotBlockingResultCue'

const cue=(position:string)=>({actors:[{name:'林',color:'蓝色',position}]})
const image={prompt:'林站在桌前。',meta:{sceneDraftKey:'shot-blocking:v1',blockingForVideoNodeId:'v1',shotBlockingCue:cue('桌前')}}
const file=(id:string)=>({type:'image',id,url:'file:///'+id+'.png'})

it('resolves by result id and file and never substitutes a revised card for a historical drawing',()=>{
  const old={...file('old'),shotBlockingCue:cue('窗边')}
  const unsaved=file('undocumented')
  const current={...file('new'),provenance:{params:{extras:{shotBlockingCue:cue('门内')}}}}
  const card={...image,result:current,history:[old,unsaved]}
  expect(shotBlockingResultCue(card,old)).toEqual(cue('窗边'))
  expect(shotBlockingResultCue(card,current)).toEqual(cue('门内'))
  expect(shotBlockingResultCue(card,unsaved)).toBeUndefined()
  expect(shotBlockingResultCue(card,{id:old.id,url:current.url})).toBeUndefined()
})

it.each([blockingLineArtPrompt,blockingEditLineArtPrompt,(value:string)=>value])('recovers an older selected drawing only when the submitted and saved drawing prompts match',wrap=>{
  const result={...file('old'),provenance:{prompt:wrap(image.prompt)}}
  expect(shotBlockingResultCue({...image,result},result)).toEqual(image.meta.shotBlockingCue)
  expect(shotBlockingResultCue({...image,prompt:'改编草稿。',result},result)).toBeUndefined()
  expect(shotBlockingResultCue({...image,result,meta:{...image.meta,shotBlockingReuse:{videoId:'other'}}},result)).toBeUndefined()
})

it('captures an independent structured cue when submission starts',()=>{
  const card={...image,meta:{...image.meta,shotBlockingCue:cue('东门')}}
  const snapshot=snapshotShotBlockingCue(card)
  card.meta.shotBlockingCue.actors[0].position='西门'
  expect(snapshot).toEqual(cue('东门'))
})

it('reads only explicit color labels from the pinned submitted prompt when a legacy drawing has no structured cue',()=>{
  const old={...file('old'),provenance:{prompt:'林（靛蓝线）坐在门口；\n沈（深红线）坐在窗边。'}}
  const current={...file('new'),provenance:{prompt:'林（绿线）坐在门口。'}}
  const card={...image,prompt:'林（紫线）坐在窗边。',result:current,history:[old]}
  expect(submittedShotBlockingColors(card,old)).toEqual([{name:'林',color:'靛蓝'},{name:'沈',color:'深红'}])
  expect(shotBlockingResultCue(card,old)).toBeUndefined()
  expect(submittedShotBlockingColors(card,{id:old.id,url:current.url})).toBeUndefined()
  const ambiguous={...old,provenance:{prompt:'林（靛蓝线）坐在门口；林（绿色线）坐在窗边。'}}
  expect(submittedShotBlockingColors({...card,history:[ambiguous]},old)).toBeUndefined()
})

it('resolves the exact inherited file through legacy reuse cards and stops on broken or cyclic links',()=>{
  const result={...file('first'),provenance:{prompt: image.prompt}}
  const reuse=(id:string)=>({...image,result,meta:{...image.meta,shotBlockingCue:cue('无关的走位'),
    shotBlockingReuse:{imageNodeId:id,resultId:result.id}}})
  const first={...image,result}
  const chain=new Map([['first',first],['middle',reuse('first')]])
  expect(shotBlockingResultCue(reuse('middle'),result,chain)).toEqual(image.meta.shotBlockingCue)
  expect(shotBlockingResultCue(reuse('missing'),result,chain)).toBeUndefined()
  chain.set('first',reuse('middle'))
  expect(shotBlockingResultCue(reuse('first'),result,chain)).toBeUndefined()
})
