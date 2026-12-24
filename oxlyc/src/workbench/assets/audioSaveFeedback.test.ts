import { afterEach, describe, expect, it, vi } from 'vitest'
import { acknowledgeSplitUrls, announceSavedAudio, AUDIO_SAVED_EVENT, pendingSplitUrls } from './audioSaveFeedback'

const split = (projectId: string, url: string) => announceSavedAudio({
  projectId, url, action: 'split', requestId: url, sourceNodeId: 'original',
})

afterEach(() => {
  for (const project of ['first', 'second']) acknowledgeSplitUrls(project, new Set(pendingSplitUrls(project)))
  vi.unstubAllGlobals()
})

describe('pending audio extractions', () => {
  it('keeps files even if the animation cannot play, and acknowledges only the viewed batch', () => {
    vi.stubGlobal('window', new EventTarget())
    expect(split('first', 'one')).toBe(false)
    split('first', 'two')
    split('second', 'other')
    const batch = pendingSplitUrls('first')
    expect(batch).toEqual(['two', 'one'])
    split('first', 'later')
    acknowledgeSplitUrls('first', new Set(batch))
    expect(pendingSplitUrls('first')).toEqual(['later'])
    expect(pendingSplitUrls('second')).toEqual(['other'])
  })

  it('preserves the notification contract and never treats a join as a new extraction', () => {
    vi.stubGlobal('window', new EventTarget())
    window.addEventListener(AUDIO_SAVED_EVENT, event => event.preventDefault())
    expect(split('first', 'new')).toBe(true)
    announceSavedAudio({ projectId: 'first', url: 'mix', action: 'join', name: 'Mix', origin: {} as DOMRect })
    expect(pendingSplitUrls('first')).toEqual(['new'])
  })
})
