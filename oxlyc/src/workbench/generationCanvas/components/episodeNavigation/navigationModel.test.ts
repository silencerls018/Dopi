import { describe, expect, it } from 'vitest'
import { dockLayout, numberIndex, pickerLayout, revealOffset, type Choice } from './navigationModel'
import { validCanvasName } from '../../../project/validCanvasName'

function scenes(n: number): Choice[] {
  return Array.from({ length: n }, (_, i) => ({ key: 'canvas' + i, number: i + 1, label: '1-' + (i + 1) }))
}

describe('episode dock', () => {
  it('keeps every control inside the available strip even on touch layouts', () => {
    for (const en of [true, false]) for (const touch of [true, false]) {
      for (const count of [1, 2, 3, 4, 5, 6, 7, 8, 55, 200]) for (let w = 156; w <= 1450; w++) {
        const d = dockLayout(w, count, touch, en)
        const gaps = (d.visible - 1 + (d.arrows ? 2 : 0)) * d.tabGap + (Number(d.all) + Number(d.plus)) * d.sectionGap
        const used = d.visible * d.tabWidth + (d.arrows ? d.arrowWidth * 2 : 0) +
          d.directoryWidth + d.createWidth + gaps
        if (d.sectionGap <= d.tabGap || d.tabWidth < 44) throw new Error(JSON.stringify({ w, count, d }))
        if (w > 156 && d.visible < dockLayout(w - 1, count, touch, en).visible)
          throw new Error('Widening the dock hid an episode ' + JSON.stringify({ w, count, en, touch, d }))
        if (used > w || d.visible < 1 || d.visible > count || d.arrows !== (d.visible < count))
          throw new Error(JSON.stringify({ w, en, touch, count, used, d }))
      }
    }
  })
  it('separates the directory and create actions from episode tabs without adding a page', () => {
    for (const count of [2, 5]) {
      expect(dockLayout(680, count, false, false)).toMatchObject({
        visible: count, arrows: false, sectionGap: 18, tabGap: 4, fullLabel: true, longAdd: true,
      })
    }
  })
  it('keeps the selected episode visible only when asked, allowing independent paging', () => {
    expect(revealOffset(0, 55, 7, 48)).toBe(42)
    expect(revealOffset(53, 55, 7)).toBe(48)
    expect(revealOffset(14, 55, 7, 15)).toBe(14)
    expect(revealOffset(14, 55, 7, 0)).toBe(0)
    expect(revealOffset(14, 2, 7)).toBe(0)
  })
  it('switches between compact previews and a grid of up to five rows', () => {
    expect(pickerLayout(scenes(5), 600, false)).toMatchObject({ grid: false, pageSize: 5 })
    expect(pickerLayout(scenes(12), 600, false)).toMatchObject({ grid: true, cols: 5 })
    for (const n of [30, 40, 50, 80]) {
      expect(pickerLayout(scenes(n), 620, false)).toMatchObject({ cols: 10, pageSize: 50 })
      expect(pickerLayout(scenes(n), 350, false)).toMatchObject({ cols: 5, pageSize: 25 })
      expect(pickerLayout(scenes(n), 470, true)).toMatchObject({ cols: 5, pageSize: 25 })
    }
  })
  it('does not renumber missing scenes, hide ambiguous canvases or turn the directory into a list for one custom group', () => {
    const items = scenes(40).filter(e => e.number !== 8)
    expect(numberIndex(items, '008')).toBe(-1)
    expect(numberIndex(items, '037')).toBe(35)
    expect(pickerLayout([...items, items[0]], 600, false).grid).toBe(false)
    expect(pickerLayout([...items, { key: 'a', number: null, label: '1-2A' }], 600, false).grid).toBe(false)
    expect(pickerLayout([...items, { key: 'other', number: null, label: 'Other' }], 600, false).grid).toBe(true)
  })
  it('applies the same directory constraints to user and agent scene names', () => {
    for (const name of ['', ' ', 'CON', 'AUX.txt', 'assets', 'exports', 'canvas-1', '1/1', '1:2', '..', 'a'.repeat(91)])
      expect(validCanvasName(name)).toBe(false)
    expect(validCanvasName('第一集 海边')).toBe(true)
    expect(validCanvasName('1-2A')).toBe(true)
  })
})
