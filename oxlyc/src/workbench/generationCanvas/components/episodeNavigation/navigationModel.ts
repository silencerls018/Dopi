import { canvasSceneNumber, type CanvasEpisode } from '../../../project/canvasEpisodes'
import type { ProjectGenerationCanvasEntry } from '../../../project/projectRecordSchema'

export type Panel =
  | { kind: 'directory'; pageKey?: string }
  | { kind: 'scenes'; key: string; viaDirectory: boolean; revealId?: string }
  | { kind: 'create'; key?: string; viaDirectory: boolean }

export type Choice = {
  key: string
  number: number | null
  label: string
  detail?: string
  canvas?: ProjectGenerationCanvasEntry
}

export function sceneChoices(group: CanvasEpisode): Choice[] {
  return group.scenes.map(canvas => ({
    key: canvas.id, number: canvasSceneNumber(canvas), label: canvas.name, detail: canvas.sceneSummary, canvas,
  }))
}

// Never assign synthetic numbers to named canvases, or silently hide one of two matching slates.
export function pickerLayout(items: Choice[], width: number, touch: boolean) {
  const numbers = items.map(item => item.number)
  const grid = items.length > 5 && numbers.every((n, i) => n === null
    ? !items[i].canvas && items[i].key === 'other'
    : n >= 0 && n <= 999) &&
    new Set(numbers).size === items.length
  const wide = items.length > 20 && width >= (touch ? 516 : 452)
  const cols = grid ? wide ? 10 : 5 : 1
  const panelWidth = grid ? wide ? touch ? 512 : 468 : 304 : 312
  return { grid, cols, pageSize: cols * 5, width: Math.min(width, panelWidth) }
}

export function dockLayout(width: number, count: number, touch: boolean, en: boolean) {
  const hit = touch ? 44 : 32
  const tab = en ? 76 : 72
  const directoryLabel = en ? 100 : 68
  const createLabel = en ? 124 : 96
  const maxVisible = 7
  const all = count > 1
  const tabGap = width < 240 ? 2 : 4
  const sectionGap = width < 300 ? 10 : width < 400 ? 14 : 18
  const track = (n: number) => n * tab + Math.max(0, n - 1) * tabGap
  const paging = 2 * (hit + tabGap)
  // A wider dock must never remove a visible episode to make way for a label.
  // Creation remains available inside the directory on the narrowest canvases.
  const minimumTrack = count === 2 ? track(2) : paging + 60
  const plus = !all || width >= hit * 2 + minimumTrack + 2 * sectionGap
  const boundaries = (Number(all) + Number(plus)) * sectionGap
  const space = Math.max(0, width - boundaries)
  const shortTrack = count <= 3 ? track(count) : track(2) + paging
  const fullLabel = all && space >= directoryLabel + hit + shortTrack
  const directoryWidth = all ? fullLabel ? directoryLabel : hit : 0
  const fullTrack = track(Math.min(maxVisible, count)) + (count > maxVisible ? paging : 0)
  const longAdd = plus && space >= directoryWidth + createLabel + fullTrack
  const createWidth = plus ? longAdd ? createLabel : hit : 0
  const room = space - directoryWidth - createWidth
  const arrows = all && (count > maxVisible || track(count) > room)
  const arrowWidth = Math.min(hit, Math.max(24, Math.floor((room - 56) / 2) - tabGap))
  const remaining = room - (arrows ? 2 * (arrowWidth + tabGap) : 0)
  const visible = Math.max(1, Math.min(maxVisible, count, Math.floor((remaining + tabGap) / (tab + tabGap))))
  const tabWidth = Math.max(44, Math.min(tab, Math.floor((remaining + tabGap) / visible) - tabGap))
  return { all, plus, longAdd, fullLabel, arrows, visible, tabWidth, arrowWidth, directoryWidth, createWidth, sectionGap, tabGap }
}

export function revealOffset(start: number, length: number, capacity: number, reveal?: number) {
  const max = Math.max(0, length - capacity)
  if (reveal !== undefined && reveal >= 0) {
    if (reveal < start) start = reveal
    if (reveal >= start + capacity) start = reveal - capacity + 1
  }
  return Math.max(0, Math.min(max, start))
}

export function numberIndex(items: Choice[], typed: string) {
  if (!typed) return -1
  const n = Number(typed)
  return items.findIndex(item => item.number === n)
}
