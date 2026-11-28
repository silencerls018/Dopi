import { describe, expect, it } from 'vitest'
import { clearPinnedCards, layoutAssetBoard, reportNodeId } from './assetBoardLayout'

describe('asset board geometry', () => {
  it('fills columns even for a single category and places the next card below the shortest column', () => {
    const ids = ['person-1', 'person-2', 'person-3', 'person-4']
    const board = layoutAssetBoard(ids, 1010, new Map([['person-2', 315]]), {})
    expect(new Set(ids.slice(0, 3).map(id => board.positions.get(id)!.x)).size).toBe(3)
    expect(ids.slice(0, 3).map(id => board.positions.get(id)!.y)).toEqual([20, 20, 20])
    expect(board.positions.get('person-4')).toEqual({ x: 24, y: 226 })
    expect(board.width).toBe(1010)
  })

  it('fits a single column on phones and uses only the visible assets', () => {
    const board = layoutAssetBoard(['one', 'two'], 320, new Map(), { hidden: { x: 1000, y: 1000 } })
    expect(board.positions.get('one')).toEqual({ x: 12, y: 20 })
    expect(board.positions.get('two')!.x).toBe(12)
    expect(board.cardWidth).toBe(296)
    expect(board.width).toBe(320)
    expect(board.positions.has(reportNodeId)).toBe(false)
    expect(layoutAssetBoard(['one'], 480, new Map(), {}).cardWidth).toBe(456)
  })

  it('respects saved coordinates and lays out automatic cards around them', () => {
    const saved = { pinned: { x: 30, y: 25 } }
    const board = layoutAssetBoard([reportNodeId, 'pinned', 'auto'], 480, new Map([['pinned', 410]]), saved)
    expect(board.positions.get('pinned')).toEqual(saved.pinned)
    expect(board.positions.get(reportNodeId)!.y).toBe(451)
    expect(board.positions.get('auto')!.y).toBeGreaterThan(451 + 152)
    expect(layoutAssetBoard([reportNodeId], 900, new Map(), {}).positions.get(reportNodeId)).toEqual({ x: 24, y: 20 })
  })

  it('keeps both pinned cards usable when one is dropped directly on another', () => {
    const saved = { pinned: { x: 24, y: 20 } }
    const heights = new Map([['pinned', 120], ['other', 80]])
    const { positions, cardWidth } = layoutAssetBoard(['pinned', 'other'], 900, heights, saved)
    expect(clearPinnedCards('other', { x: 26, y: 36 }, cardWidth, 80, positions, heights, saved)).toEqual({ x: 26, y: 156 })
    expect(clearPinnedCards('pinned', { x: 72, y: 56 }, cardWidth, 120, positions, heights, saved)).toEqual({ x: 72, y: 56 })
  })

  it('shows every populated category side by side, keeping the selected order within each one', () => {
    const groups = [{ category: 'character' as const, ids: ['b', 'a'] },
      { category: 'scene' as const, ids: ['s'] }, { category: 'prop' as const, ids: ['p'] }]
    const board = layoutAssetBoard([reportNodeId, 'a', 'b', 's', 'p'], 960, new Map(), {}, groups)
    expect(board.headings.map(h => [h.category, h.count])).toEqual([['character', 2], ['scene', 1], ['prop', 1]])
    expect(new Set(board.headings.map(h => h.y)).size).toBe(1)
    expect(board.nodeWidth(reportNodeId)).toBe(912)
    expect(board.positions.get('b')!.y).toBeLessThan(board.positions.get('a')!.y)
    expect(board.headings.every(h => h.y > board.positions.get(reportNodeId)!.y)).toBe(true)
    expect(board.width).toBe(960)
  })

  it('stacks sections in narrow windows and keeps headings clear of older manually placed nodes', () => {
    const saved = { prop: { x: 12, y: 15 } }
    const groups = [{ category: 'character' as const, ids: ['lead'] },
      { category: 'scene' as const, ids: [] }, { category: 'prop' as const, ids: ['prop'] }]
    const board = layoutAssetBoard(['lead', 'prop'], 360, new Map([['prop', 124]]), saved, groups)
    expect(board.positions.get('prop')).toEqual(saved.prop)
    expect(board.headings.map(h => h.category)).toEqual(['character', 'prop'])
    expect(board.headings[0].y).toBeGreaterThan(saved.prop.y + 124)
    expect(board.headings[1].y).toBeGreaterThan(board.positions.get('lead')!.y + 190)
    expect(board.width).toBe(360)
  })
})
