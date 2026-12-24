import { expect, it, vi } from 'vitest'
import { attachWaveformAudio, pauseOtherWaveformPlayers, playingCanvasAudio, playWaveformAudio } from './audioWaveformSession'

function player() {
  return {
    src: '',
    getAttribute() { return this.src || null },
    pause: vi.fn(),
    removeAttribute() { this.src = '' },
    load: vi.fn(),
  }
}

it('only routes Space to a playing canvas clip in this window, even during buffering', async () => {
  const doc = {} as Document
  const media = {
    ...player(), ownerDocument: doc, paused: true,
    play() { this.paused = false; return Promise.resolve() },
    pause() { this.paused = true },
  }
  const clip = media as unknown as HTMLAudioElement
  const untouched = { ...player(), paused: true }
  vi.useFakeTimers()
  const detach = attachWaveformAudio(clip, 'canvas', true)
  const remove = attachWaveformAudio(untouched, 'untouched')
  try {
    await playWaveformAudio(clip, true)
    expect(playingCanvasAudio(doc)).toBe(clip)
    expect(playingCanvasAudio({} as Document)).toBeUndefined()
    pauseOtherWaveformPlayers(clip)
    expect(untouched.pause).not.toHaveBeenCalled()
    clip.pause()
    expect(playingCanvasAudio(doc)).toBeUndefined()
  } finally {
    detach()
    remove()
    vi.runAllTimers()
    vi.useRealTimers()
  }
  await playWaveformAudio(clip, false)
  expect(playingCanvasAudio(doc)).toBeUndefined()
})

it('silences removed cards immediately and never resets a reattached player', () => {
  vi.useFakeTimers()
  try {
    const cards = Array.from({ length: 40 }, player)
    const detach = cards.map((card, i) => attachWaveformAudio(card, 'clip-' + i, true))
    for (const stop of detach) stop()
    pauseOtherWaveformPlayers(player())
    for (const card of cards) {
      expect(card.pause).toHaveBeenCalledOnce()
      expect(card.src).toBe('')
      expect(card.load).not.toHaveBeenCalled()
    }
    const [reused, ...removed] = cards
    const stop = attachWaveformAudio(reused, 'new-clip', true)
    vi.runAllTimers()
    expect(reused.load).not.toHaveBeenCalled()
    expect(reused.src).toBe('new-clip')
    for (const card of removed) expect(card.load).toHaveBeenCalledOnce()
    stop()
    vi.runAllTimers()
    expect(reused.load).toHaveBeenCalledOnce()
  } finally {
    vi.useRealTimers()
  }
})
