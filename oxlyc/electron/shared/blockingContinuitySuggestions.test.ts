import { expect, it } from 'vitest'
import { blockingContinuitySuggestions } from './blockingContinuitySuggestions'
import { blockingShotSequence } from './blockingShotOrder'
import { emptyBlockingFrame, type SceneBlockingSnapshot } from './sceneBlocking'

const shot = (n: number, script: string, scene = '08') => ({ kind: 'video', id: 'n' + n,
  title: 'SCENE ' + scene + ' · 节点 ' + n, prompt: '[剧本原文]\n' + script })
const first = shot(1, '林岚走到门口。')
const second = shot(2, '林岚站在门口。林岚走到窗边。')
const third = shot(3, '林岚站在窗边。林岚看向墙上的画。')
const scene = (): SceneBlockingSnapshot => ({ sceneId:'08', readyA:false, readyB:false, record: {
  sceneId:'08', revision:1, movement:'林岚走到窗边', bindings:{},
  A:{...emptyBlockingFrame(), description:'林岚站在门口。'}, B:{...emptyBlockingFrame(), description:'林岚站在窗边。'} } })

it('uses actual shot order and witnesses both sides of a cut before proposing the shared layout', () => {
  expect(blockingContinuitySuggestions(scene(), [third, first, second])).toEqual({count:3, shotEndpoints:{
    n1:{end:'A'}, n2:{start:{fromShotId:'n1'},end:'B'}, n3:{start:{fromShotId:'n2'},end:'B'} }})
})

it('keeps locked shots, user choices, flashbacks, shared excerpts and missing evidence out of the suggestions', () => {
  const snap = scene()
  snap.record!.shotEndpoints = {n1:{end:'script'}, n2:{start:'B'}}
  expect(blockingContinuitySuggestions(snap, [first, second, {...third,locked:true}]).shotEndpoints)
    .toEqual({n2:{end:'B'}})
  const flash = {...second, title:second.title + ' · 闪回'}
  expect(blockingContinuitySuggestions(scene(), [first, flash, third]).shotEndpoints).toEqual({
    n1:{end:'A'}, n3:{start:'B',end:'B'} })
  expect(blockingContinuitySuggestions(scene(), [second, {...third,prompt:second.prompt}]).count).toBe(0)
  expect(blockingContinuitySuggestions(scene(), [shot(1,'黑屏。'),shot(2,'她说：“也许会下雨。”')]).count).toBe(0)
  snap.record!.bindings = {'shot-number:2':'reverse'}
  expect(blockingContinuitySuggestions(snap, [first, second]).count).toBe(0)
})

it('never derives a neighbor from a canvas position, a duplicated number, a missing shot or another episode', () => {
  const alt = {...second,id:'take-2'}
  const odd = {...shot(4,''),title:'特写'}
  const proxy = {...second,id:'mirror',meta:{classificationMirrorOf:'n2'}}
  const rows = blockingShotSequence([third, alt, odd, proxy, first, second, shot(5,'','07')],'08')
  expect(rows.map(row => row.shot.id)).toEqual(['n1','take-2','n2','n3','n4'])
  expect(rows.every(row => !row.previous && !row.next)).toBe(true)
  expect(blockingShotSequence([first,third],'08').every(row => !row.next && !row.previous)).toBe(true)
  expect(blockingShotSequence([shot(1,'','1-08'),shot(2,'','2-08')],'08')[0].next).toBeUndefined()
})
