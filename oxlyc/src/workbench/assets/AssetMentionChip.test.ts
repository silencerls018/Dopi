import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import '../../i18n'
import { attachWaveformAudio, pauseOtherWaveformPlayers } from '../../media/audioWaveformSession'
import { HoverContent, type PreviewMedia } from './AssetHoverPreview'

describe('asset mention audio hover preview', () => {
  const media: PreviewMedia = { kind: 'audio', name: 'preview', renderUrl: 'preview.mp3' }
  it('requests native autoplay only while previewing an inline mention', () => {
    const preview = (context: 'mention' | 'choice') => renderToStaticMarkup(createElement(HoverContent, { media, context }))
    expect(preview('mention')).toMatch(/<audio[^>]*autoplay/i)
    expect(preview('choice')).not.toMatch(/<audio[^>]*autoplay/i)
  })

  it('stops and unloads the preview on unmount so the next hover starts from the beginning', () => {
    const audio = { src: '', getAttribute: () => null, pause: vi.fn(), removeAttribute: vi.fn(), load: vi.fn() }
    const dispose = attachWaveformAudio(audio, media.renderUrl)
    expect(audio.src).toBe(media.renderUrl)
    dispose()
    expect(audio.pause).toHaveBeenCalledOnce()
    expect(audio.removeAttribute).toHaveBeenCalledWith('src')
    expect(audio.load).toHaveBeenCalledOnce()
    pauseOtherWaveformPlayers({ ...audio })
    expect(audio.pause).toHaveBeenCalledOnce()
  })
})
