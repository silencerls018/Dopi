import { describe, expect, it } from 'vitest'
import type { AssetRef } from '../../../assets/assetTypes'
import { findSavedAudio, savedAudioViewport } from './useSavedAudioView'
import { INITIAL_ORB_BOARD, layoutOrbBoard, orbNodeInView } from './orbBoardModel'

const target = { projectId: 'p', url: 'oxlyc-local://asset/p/assets/take%202.wav' }
const sound: AssetRef = {
  id: 'new', name: '同名音频', kind: 'audio', source: 'project', renderUrl: target.url,
  origin: { source: 'project', projectId: 'p', relativePath: 'assets/take 2.wav' },
}

describe('view a saved file in the audio library', () => {
  it('matches the actual file, including encoded paths, render cache keys and project aliases', () => {
    const old: AssetRef = { ...sound, id: 'old', renderUrl: 'oxlyc-local://asset/p/assets/take.wav',
      origin: { source: 'project', projectId: 'p', relativePath: 'assets/take.wav' } }
    expect(findSavedAudio([old, sound], target)).toBe(sound)
    const changed = { ...sound, renderUrl: 'oxlyc-local://asset/p/assets/take 2.wav?v=12' }
    expect(findSavedAudio([old, changed], target)).toBe(changed)
    const alias = { ...sound, renderUrl: 'oxlyc-local://asset/p/media/id.wav' }
    expect(findSavedAudio([alias], target)).toBe(alias)
    expect(findSavedAudio([old], target)).toBeUndefined()
  })

  it('does not match non-audio or a similarly named asset from a different project', () => {
    expect(findSavedAudio([{ ...sound, kind: 'video' }], target)).toBeUndefined()
    expect(findSavedAudio([sound], { ...target, projectId: 'foreign' })).toBeUndefined()
    expect(findSavedAudio([{ ...sound, renderUrl: 'oxlyc-local://asset/foreign/assets/take%202.wav' }], target)).toBeUndefined()
  })

  it('only falls back within an unviewed batch when opening Audio directly', () => {
    const foreign = { ...sound, renderUrl: 'oxlyc-local://asset/other/clip.wav' }
    const removed = { ...target, url: 'oxlyc-local://asset/p/removed.wav', urls: [foreign.renderUrl, target.url] }
    expect(findSavedAudio([foreign, sound], removed)).toBeUndefined()
    expect(findSavedAudio([foreign, sound], { ...removed, automatic: true })).toBe(sound)
    expect(findSavedAudio([sound], { ...removed, automatic: true, urls: [] })).toBeUndefined()
  })

  it('keeps a readable visible card in place and zooms in from a fit-to-all overview', () => {
    const node = layoutOrbBoard([sound], 'assets', {}).nodes[0]
    const rail = { offsetLeft: 12, offsetWidth: 128, offsetTop: 84 }
    const size = { width: 1200, height: 760 }
    expect(savedAudioViewport(INITIAL_ORB_BOARD, node, size, rail)).toBe(INITIAL_ORB_BOARD)
    const overview = { ...INITIAL_ORB_BOARD, zoom: .12 }
    expect(savedAudioViewport(overview, node, size, rail).zoom).toBe(INITIAL_ORB_BOARD.zoom)
  })

  it('brings an offscreen clip into view without moving it or unnecessarily changing the zoom', () => {
    const before = { positions: { new: { x: -8500, y: 9000 } }, offset: { x: 20, y: 50 }, zoom: 1.2 }
    const node = layoutOrbBoard([sound], 'assets', before.positions).nodes[0]
    const rail = { offsetLeft: 12, offsetWidth: 128, offsetTop: 84 }
    for (const width of [480, 1440]) {
      const size = { width, height: 600 }
      expect(orbNodeInView(node.position, before, size, node)).toBe(false)
      const next = savedAudioViewport(before, node, size, rail)
      expect(next.positions).toBe(before.positions)
      expect(orbNodeInView(node.position, next, size, node)).toBe(true)
      const x = node.position.x * next.zoom + next.offset.x
      expect(x).toBeGreaterThan(rail.offsetLeft + rail.offsetWidth)
      expect(x + node.width * next.zoom).toBeLessThan(width)
      if (width === 1440) expect(next.zoom).toBe(before.zoom)
    }
  })
})
