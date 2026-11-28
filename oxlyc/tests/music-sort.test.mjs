import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { URL } from 'node:url'
const context = vm.createContext({ Intl, localStorage: { getItem() { throw new Error('Unavailable') }, setItem() { throw new Error('Unavailable') } } })
vm.runInContext(readFileSync(new URL('../resources/music-workbench/src/music-sort.js', import.meta.url), 'utf8'), context)
describe('music list ordering', () => {
  const tracks = [{ index: 9, title: 'Music 10', duration: 0 }, { index: 4, title: 'Music 2', duration: 60 }, { index: 6, title: 'Music 1', duration: 15 }]
  it('sorts names naturally without mutating backend indexes or the default order', () => {
    expect(Array.from(context.sortMusicItems(tracks, 'name-asc'), track => track.index)).toEqual([6, 4, 9])
    expect(Array.from(context.sortMusicItems(tracks, 'name-desc'), track => track.index)).toEqual([9, 4, 6])
    expect(Array.from(context.sortMusicItems(tracks, 'original'), track => track.index)).toEqual([9, 4, 6])
    expect(tracks.map(track => track.index)).toEqual([9, 4, 6])
  })
  it('keeps unknown durations at the end in either direction', () => {
    expect(Array.from(context.sortMusicItems(tracks, 'duration-asc'), track => track.index)).toEqual([6, 4, 9])
    expect(Array.from(context.sortMusicItems(tracks, 'duration-desc'), track => track.index)).toEqual([4, 6, 9])
  })
  it('sorts favorites by their original creation timestamp and nested title', () => {
    const favorites = tracks.map((track, index) => ({ track, createdAt: `2026-10-${24 - index}T12:00:00Z` }))
    expect(Array.from(context.sortMusicItems(favorites, 'time-desc'), item => item.track.index)).toEqual([9, 4, 6])
    expect(Array.from(context.sortMusicItems(favorites, 'time-asc'), item => item.track.index)).toEqual([6, 4, 9])
    expect(Array.from(context.sortMusicItems(favorites, 'name-asc'), item => item.track.index)).toEqual([6, 4, 9])
  })
  it('keeps sorting usable when local storage cannot be written', () => {
    expect(context.musicSortPreference('search', 'original')).toBe('original')
    expect(() => context.saveMusicSortPreference('search', 'name-asc')).not.toThrow()
  })
})
