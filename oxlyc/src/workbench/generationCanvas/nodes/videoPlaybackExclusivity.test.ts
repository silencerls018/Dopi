import { describe, expect, it, vi } from 'vitest'
import { claimExclusiveVideoPlayback, pauseVideo } from './videoPlaybackExclusivity'

function video(): HTMLVideoElement {
  return { muted: false, pause: vi.fn() } as unknown as HTMLVideoElement
}

describe('videoPlaybackExclusivity', () => {
  it('主动播放器不动，其余播放器全部暂停并静音', () => {
    const canvas = video()
    const dialog = video()
    dialog.muted = true
    const fullscreen = video()
    const root = { querySelectorAll: vi.fn(() => [canvas, dialog, fullscreen]) }
    claimExclusiveVideoPlayback(dialog, root as unknown as Pick<Document, 'querySelectorAll'>)
    expect(canvas.pause).toHaveBeenCalledOnce()
    expect(canvas.muted).toBe(true)
    expect(dialog.pause).not.toHaveBeenCalled()
    expect(dialog.muted).toBe(false)
    expect(dialog.defaultMuted).toBe(false)
    expect(fullscreen.pause).toHaveBeenCalledOnce()
    expect(fullscreen.muted).toBe(true)
  })

  it('关闭预览时暂停当前播放器', () => {
    const current = video()
    pauseVideo(current)
    expect(current.pause).toHaveBeenCalledOnce()
  })
})
