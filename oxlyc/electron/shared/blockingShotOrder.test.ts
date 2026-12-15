import { expect, it } from 'vitest'
import { blockingShotKeys, canvasShotUsage, sceneBlockingCueKey } from './blockingShot'
import { blockingShotSequence, numberedShot, sameScene } from './blockingShotOrder'
import { linkKnownCanvases, uniqueVideoScene, videoScene } from './drama/sceneCanvasLinks'
import { emptyBlockingFrame, type SceneBlockingSnapshot } from './sceneBlocking'

const video = (id: string, title: string) => ({ id, kind: 'video', title })

it('keeps scene assignments off clearly labelled shots from other scenes on the same canvas', () => {
  const hall = video('hall', '1-2 宴会厅 · 惊醒与香槟（升格·叠化）')
  const washroom = video('washroom', '０１－０１ 洗手间 · 镜1（23s）')
  const untitled = video('untitled', '镜头 02')
  const nodes = [hall, untitled, washroom]
  const board: SceneBlockingSnapshot = { sceneId: '1-1', readyA: false, readyB: false, record: {
    sceneId: '1-1', revision: 1, A: { ...emptyBlockingFrame(), description: '甲坐在洗手台上' },
    B: emptyBlockingFrame(), movement: '', bindings: { [sceneBlockingCueKey]: 'A' },
  } }
  expect(uniqueVideoScene(nodes)).toBeUndefined()
  expect(blockingShotKeys(hall, nodes, '1-1')).toEqual([])
  expect(canvasShotUsage(hall, nodes, board).cue).toBe('')
  expect(canvasShotUsage(untitled, nodes, board).cue).toContain('甲坐在洗手台上')
  expect(canvasShotUsage(washroom, nodes, board).cue).toContain('甲坐在洗手台上')
  expect(sameScene(hall, '02')).toBe(true)
  expect(sameScene({ ...hall, meta: { crewSceneId: '1-1' } }, '1-2')).toBe(false)
})

it('links only unambiguous consecutive shots within the same scene, regardless of duration or canvas order', () => {
  const first = video('one', '1-2 宴会大厅 · 镜1 惊醒与试探（23s）')
  const next = video('two', '01–02｜镜２ 香槟 (8 秒)')
  const other = video('other', '1-1 洗手间 · 镜2')
  const nodes = [other, next, first]
  expect(blockingShotSequence(nodes, '1-2')).toEqual([{ shot: first, next }, { shot: next, previous: first }])
  expect(blockingShotSequence([first, other])).toEqual([{ shot: first }, { shot: other }])
  expect(blockingShotKeys(next, nodes, '1-2')).toContain('shot-number:2')
  expect(blockingShotKeys(next, [...nodes, video('retry', '镜2 备选')], '1-2')).not.toContain('shot-number:2')
})

it('rejects an inferred canvas link contradicted by its shots and respects a deliberately saved link', () => {
  const scenes = [{ id: '1-1' }]
  const entries = [{ id: 'canvas', name: '1-1', snapshot: { nodes: [video('shot', '1-2 宴会厅 · 镜1')] } }]
  expect(linkKnownCanvases(scenes, entries)).toEqual({ '1-1': '' })
  expect(linkKnownCanvases(scenes, entries, { '1-1': 'canvas' })).toEqual({ '1-1': 'canvas' })
})

it.each(['1-2 秒｜转身', '1–2s 转身', '1-2 seconds', '0-20 帧', '3-5:30', '镜头 12 秒', '镜 23s', '镜1.5秒', '长镜8', '镜1–2', '2026-12-15 试拍'])(
  'does not read timing, ranges or dates as a scene or shot number in %s', title => {
    const shot = video('v', title)
    expect(videoScene(shot)).toBeUndefined()
    expect(numberedShot(shot)).toBe('')
  },
)
