import {
  cinematicPalettePack, paletteObject, readDramaPalette,
  type DramaPalette, type PalettePack, type PaletteEntry,
} from '../../../../electron/shared/drama/palette'
import { parsePack } from './paletteImport'
import { rankPalettes } from '../../../../electron/shared/drama/palette/recommend'
import type { DramaVisualProfile } from '../../../../electron/shared/drama/visualProfile'
import type { DramaAsset } from '../../../../electron/shared/drama/model'

type Shelf = { selected: string; packs: PalettePack[] }
const key = 'oxlyc:drama-palettes:1'
const initial: Shelf = { selected: cinematicPalettePack.id, packs: [cinematicPalettePack] }
const unreadable = '无法读取上次导入的色库。已临时使用内置方案，原有数据未改动。'
const listeners = new Set<() => void>()
let cached: { raw: string | null; result: Shelf } | undefined
const inaccessible = { ...initial, error: unreadable }

function readShelf(raw: string | null): Shelf {
  if (!raw) return initial
  const source = paletteObject(JSON.parse(raw))
  if (!Array.isArray(source.packs)) throw new Error(unreadable)
  const imported = source.packs.map(parsePack)
  if (new Set(imported.map(p => p.id)).size !== imported.length) throw new Error(unreadable)
  const packs = imported.some(p => p.id === cinematicPalettePack.id) ? imported : [cinematicPalettePack, ...imported]
  return { selected: packs.find(p => p.id === source.selected)?.id || packs[0].id, packs }
}

export function paletteShelf(): Shelf & { error?: string } {
  try {
    const raw = localStorage.getItem(key)
    if (cached?.raw === raw) return cached.result
    const result = readShelf(raw)
    cached = { raw, result }
    return result
  } catch {
    return inaccessible
  }
}

export function watchPaletteShelf(fn: () => void) {
  const watch = (event: StorageEvent) => { if (event.key === key || event.key === null) fn() }
  window.addEventListener('storage', watch)
  listeners.add(fn)
  return () => {
    window.removeEventListener('storage', watch)
    listeners.delete(fn)
  }
}

function save(shelf: Shelf) {
  // Only persist imported data. Leave a pristine install on the shipped version across upgrades.
  const raw = JSON.stringify({ ...shelf, packs: shelf.packs.filter(p => p !== cinematicPalettePack) })
  try { localStorage.setItem(key, raw) }
  catch { throw new Error('无法保存配色库，请检查可用存储空间。当前色库未改动。') }
  cached = { raw, result: shelf }
  for (const notify of listeners) notify()
}

export function selectPack(id: string) {
  const current = paletteShelf()
  if (current.error) throw new Error(current.error)
  if (!current.packs.some(p => p.id === id)) throw new Error('找不到所选色库。')
  save({ selected: id, packs: current.packs })
}

export function installPack(pack: PalettePack, expected: PalettePack | undefined) {
  const current = paletteShelf()
  if (current.error) throw new Error(current.error)
  const previous = current.packs.find(p => p.id === pack.id)
  if (JSON.stringify(previous) !== JSON.stringify(expected)) throw new Error('另一窗口已更新该色库，请重新选择文件确认。')
  const item = JSON.stringify(pack) === JSON.stringify(cinematicPalettePack) ? cinematicPalettePack : pack
  const packs = previous ? current.packs.map(p => p === previous ? item : p) : [...current.packs, item]
  save({ selected: item.id, packs })
}

export function packChange(from: PalettePack | undefined, next: PalettePack) {
  const old = new Map(from?.rows.map(row => [row.id, row]))
  const added = next.rows.filter(row => !old.has(row.id))
  const changed = next.rows.filter(row => old.has(row.id) && JSON.stringify(row) !== JSON.stringify(old.get(row.id)))
  const removed = from ? old.size - (next.rows.length - added.length) : 0
  const same = !!from && JSON.stringify(from) === JSON.stringify(next)
  return { same, added, changed, removed }
}

export function paletteMatch(value: DramaPalette | undefined, row: DramaPalette) {
  return value?.id === row.id && value.skillId === row.skillId && value.name === row.name
    && JSON.stringify(readDramaPalette(value)?.colors) === JSON.stringify(row.colors)
}

export function activePalettePack() {
  const shelf = paletteShelf()
  return shelf.packs.find(p => p.id === shelf.selected) ?? cinematicPalettePack
}

export function quickPalettes(pack: PalettePack, value?: DramaPalette, profile?: DramaVisualProfile, asset?: DramaAsset): PaletteEntry[] {
  if (profile?.fields || profile?.autoPalette) {
    const ranked = rankPalettes(pack, profile, asset)
    const picked = pack.rows.find(row => paletteMatch(value, row))
    const first = picked ? [picked] : []
    if (ranked[0]?.score || profile.autoPalette) {
      return [...first, ...ranked.map(entry => entry.row).filter(row => row !== picked)].slice(0, 5)
    }
  }
  const favorites = pack.id === cinematicPalettePack.id ? ['03', '07', '09', '14', '11'] : []
  const preferred = favorites.flatMap(id => pack.rows.filter(row => row.id === id))
  const rows = Array.from(new Set([...preferred, ...pack.rows])).slice(0, 5)
  const picked = pack.rows.find(row => paletteMatch(value, row))
  if (picked && !rows.includes(picked)) rows[rows.length - 1] = picked
  return rows
}
