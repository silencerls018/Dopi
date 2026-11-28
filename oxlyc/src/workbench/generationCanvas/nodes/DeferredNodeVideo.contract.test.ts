import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const source = fs.readFileSync(path.join(__dirname, 'DeferredNodeMedia.tsx'), 'utf8')

describe('deferred canvas video first-frame contract', () => {
  it('requests a poster frame after metadata without enabling full preload', () => {
    expect(source).toContain('requestVideoPosterFrame(event.currentTarget)')
    expect(source).toContain('video.currentTime = Math.min(VIDEO_POSTER_FRAME_TIME_SECONDS, video.duration / 2)')
  })

  it('reveals the video only after drawable frame data is available', () => {
    const metadataHandler = source.match(/onLoadedMetadata=\{\(event\) => \{([\s\S]*?)\n\s*\}\}/)?.[1] ?? ''
    const dataHandler = source.match(/onLoadedData=\{\(event\) => \{([\s\S]*?)\n\s*\}\}/)?.[1] ?? ''

    expect(metadataHandler).not.toContain('media.markLoaded()')
    expect(dataHandler).toContain('media.markLoaded()')
  })
})
