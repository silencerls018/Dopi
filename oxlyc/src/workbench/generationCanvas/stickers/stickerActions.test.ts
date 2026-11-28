import { beforeEach, describe, expect, it } from 'vitest'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { generationCanvasNodeSchema } from '../model/generationCanvasSchema'
import { stampNode, moveNodeSticker, deleteNodeSticker } from './stickerActions'
import { normalizeNodeStickers, randomStickerRotation, stickerPoint } from './stickerModel'
import { consumeStickerPlacement } from './stickerPlacementMotion'

const state = () => useGenerationCanvasStore.getState()
const node = () => state().nodes.find(node => node.id === 'n')!
beforeEach(() => {
  state().restoreSnapshot({ nodes: [{ id: 'n', kind: 'image', title: 'image', position: { x: 20, y: 40 }, categoryId: 'shots', prompt: 'unchanged', meta: { custom: true } }], edges: [], groups: [], selectedNodeIds: [] })
})

describe('node stickers', () => {
  it('keeps random rotation upright and persists it through movement, undo and reload', () => {
    expect([0, .5, 1].map(value => randomStickerRotation(() => value))).toEqual([-15, 0, 15])
    stampNode('n', 'like', { x: .2, y: .4 })
    const original = node().stickers![0]
    expect(original.rotation).toBeGreaterThanOrEqual(-15)
    expect(original.rotation).toBeLessThanOrEqual(15)
    moveNodeSticker('n', original.id, { x: .6, y: .8 })
    expect(node().stickers![0].rotation).toBe(original.rotation)
    state().undo()
    expect(node().stickers![0]).toEqual(original)
    state().restoreSnapshot(JSON.parse(JSON.stringify(state().readDocumentSnapshot())))
    expect(node().stickers![0]).toEqual(original)
  })
  it('plays placement motion once, without saving a transient animation flag', () => {
    stampNode('n', 'star', { x: .2, y: .4 })
    const sticker = node().stickers![0]
    expect(consumeStickerPlacement(sticker.id)).toBe(true)
    expect(consumeStickerPlacement(sticker.id)).toBe(false)
    expect(consumeStickerPlacement('existing-project-sticker')).toBe(false)
    expect(Object.keys(sticker).sort()).toEqual(['id', 'kind', 'rotation', 'x', 'y'])
  })
  it('stamps independently, undoes each stamp, and redoes without changing node content', () => {
    stampNode('n', 'star', { x: .2, y: .4 })
    stampNode('n', 'heart', { x: .7, y: .8 })
    expect(node().stickers).toHaveLength(2)
    state().undo()
    expect(node().stickers?.map(sticker => sticker.kind)).toEqual(['star'])
    state().redo()
    expect(node().stickers?.map(sticker => sticker.kind)).toEqual(['star', 'heart'])
    expect(node()).toMatchObject({ prompt: 'unchanged', meta: { custom: true }, position: { x: 20, y: 40 } })
  })
  it('moves/deletes only the sticker and restores its saved position on undo', () => {
    stampNode('n', 'star', { x: .2, y: .4 })
    const id = node().stickers![0].id
    moveNodeSticker('n', id, { x: .6, y: .8 })
    deleteNodeSticker('n', id)
    expect(node().stickers).toEqual([])
    state().undo()
    expect(node().stickers![0]).toMatchObject({ x: .6, y: .8 })
    state().undo()
    expect(node().stickers![0]).toMatchObject({ x: .2, y: .4 })
    expect(node().position).toEqual({ x: 20, y: 40 })
  })
  it('survives schema parsing, serialization, restore and copying with its owner', () => {
    stampNode('n', 'approved', { x: .25, y: .75 })
    expect(generationCanvasNodeSchema.parse(node()).stickers).toEqual(node().stickers)
    const snapshot = JSON.parse(JSON.stringify(state().readDocumentSnapshot()))
    state().restoreSnapshot(snapshot)
    expect(node().stickers).toEqual(snapshot.nodes[0].stickers)
    state().selectNodes(['n'])
    state().copySelectedNodes(); state().pasteNodes()
    const copy = state().nodes.find(node => node.id !== 'n')!
    expect(copy.stickers).toEqual(node().stickers)
    deleteNodeSticker(copy.id, copy.stickers![0].id)
    expect(node().stickers).toHaveLength(1)
    state().deleteNode('n')
    expect(state().nodes.some(node => node.id === 'n')).toBe(false)
    state().undo()
    expect(node().stickers).toHaveLength(1)
  })
  it('clamps relative coordinates and discards malformed decorations without rejecting legacy nodes', () => {
    expect(stickerPoint(150, 100, { left: 50, top: 50, width: 200, height: 100 })).toEqual({ x: .5, y: .5 })
    expect(stickerPoint(-10, 300, { left: 50, top: 50, width: 200, height: 100 })).toEqual({ x: 0, y: 1 })
    const good = { id: 's', kind: 'star', x: -3, y: 2 }
    expect(normalizeNodeStickers([null, good, good, { ...good, id: 'bad', kind: 'unknown' }, { ...good, id: 'nan', x: NaN }]))
      .toEqual([{ id: 's', kind: 'star', x: 0, y: 1 }])
    expect(generationCanvasNodeSchema.parse(node()).stickers).toBeUndefined()
  })
})
