import { describe, expect, it } from 'vitest'
import { INITIAL_ORB_BOARD, layoutOrbBoard, normalizeOrbBoard, orbBoardKey, orbNodeInView, zoomOrbBoard } from './orbBoardModel'
import type { AssetRef } from '../../../assets/assetTypes'

const asset = (id: string, kind: AssetRef['kind'] = 'image'): AssetRef => ({ id, kind, name: id, renderUrl: id,
  source: 'canvas', origin: { source: 'canvas', nodeId: id } })
describe('independent orb canvases', () => {
  it('uses independent project/view keys and rejects corrupt camera state', () => {
    expect(orbBoardKey('p', 'assets')).not.toBe(orbBoardKey('p', 'generated'))
    expect(orbBoardKey('p', 'assets')).not.toBe(orbBoardKey('other', 'assets'))
    expect(orbBoardKey('p', 'generated', 'image')).not.toBe(orbBoardKey('p', 'generated', 'video'))
    expect(orbBoardKey('p', 'generated', 'all')).toBe(orbBoardKey('p', 'generated'))
    expect(normalizeOrbBoard({ zoom: NaN, offset: { x: Infinity, y: 0 }, positions: { bad: { x: 1 }, good: { x: 1, y: 2 } } })).toEqual({ ...INITIAL_ORB_BOARD, positions: { good: { x: 1, y: 2 } } })
  })
  it('lays out all media as world-space nodes, respects moved positions, and separates media groups', () => {
    const assets = [...Array.from({ length: 31 }, (_, i) => asset(String(i))), asset('v', 'video'), asset('a', 'audio')]
    const placed = layoutOrbBoard(assets, 'generated', { '0': { x: -300, y: 500 } })
    expect(placed.nodes).toHaveLength(33)
    expect(placed.nodes[0].position).toEqual({ x: -300, y: 500 })
    expect(placed.headings.map((h) => h.key)).toEqual(['image', 'video', 'audio'])
    expect(placed.nodes[31].position.y).toBeGreaterThan(placed.nodes[30].position.y)
    expect(assets[0]).not.toHaveProperty('position')
  })
  it('zooms about the pointer without changing world coordinates', () => {
    const point = { x: 400, y: 300 }, before = INITIAL_ORB_BOARD
    const after = zoomOrbBoard(before, 1.7, point)
    expect((point.x - after.offset.x) / after.zoom).toBeCloseTo((point.x - before.offset.x) / before.zoom)
    expect((point.y - after.offset.y) / after.zoom).toBeCloseTo((point.y - before.offset.y) / before.zoom)
    expect(after.positions).toBe(before.positions)
    expect(zoomOrbBoard(before, 99, point).zoom).toBe(3)
  })
  it('culls only offscreen nodes without removing them from the board', () => {
    expect(orbNodeInView({ x: 0, y: 0 }, INITIAL_ORB_BOARD, { width: 1000, height: 700 })).toBe(true)
    expect(orbNodeInView({ x: 10000, y: 0 }, INITIAL_ORB_BOARD, { width: 1000, height: 700 })).toBe(false)
  })
})
