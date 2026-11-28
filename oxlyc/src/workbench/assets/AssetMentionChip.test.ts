import { describe, expect, it } from 'vitest'
import {
  playAssetMentionHoverAudio,
  stopAssetMentionHoverAudio,
} from './AssetMentionChip'

describe('asset mention audio hover preview', () => {
  it('restarts audio on hover and stops it when the pointer leaves', async () => {
    let currentTime = 12
    let playCount = 0
    let pauseCount = 0
    const audio = {
      get currentTime() { return currentTime },
      set currentTime(value: number) { currentTime = value },
      pause: () => { pauseCount += 1 },
      play: () => {
        playCount += 1
        return Promise.resolve()
      },
    }

    playAssetMentionHoverAudio(audio)
    await Promise.resolve()
    expect(currentTime).toBe(0)
    expect(playCount).toBe(1)
    expect(pauseCount).toBe(1)

    currentTime = 8
    stopAssetMentionHoverAudio(audio)
    expect(currentTime).toBe(0)
    expect(pauseCount).toBe(2)
  })

  it('does not surface a rejected autoplay attempt', async () => {
    const audio = {
      currentTime: 0,
      pause: () => undefined,
      play: () => Promise.reject(new Error('blocked')),
    }

    expect(() => playAssetMentionHoverAudio(audio)).not.toThrow()
    await Promise.resolve()
  })
})
