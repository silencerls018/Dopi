import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const guardSource = fs.readFileSync(path.join(__dirname, 'NodeVideoPlaybackGuard.tsx'), 'utf8')
const nodeSource = fs.readFileSync(path.join(__dirname, 'BaseGenerationNode.tsx'), 'utf8')
const styleSource = fs.readFileSync(path.join(__dirname, '../../../styles/video-player.css'), 'utf8')

describe('canvas node video player contract', () => {
  it('uses the custom hover controls instead of Chromium native controls', () => {
    expect(guardSource).toContain('data-node-video-player="true"')
    expect(guardSource).toContain("hovered ? 'translate-y-0 opacity-100'")
    expect(guardSource).toContain('oxlyc-video-player__seek')
    expect(nodeSource).not.toContain('handleVideoNodePointerEnter')
    expect(nodeSource).not.toMatch(/<NodeVideoPlaybackGuard[\s\S]*?\scontrols\s/)
  })

  it('keeps a central play affordance while paused only outside generation', () => {
    expect(guardSource).toContain('{!generating && paused ? (')
    expect(guardSource).toContain('<IconPlayerPlayFilled')
    expect(nodeSource).toContain('generating={isGenerating}')
  })

  it('keeps the existing delayed hover preview and rewinds on leave', () => {
    expect(guardSource).toContain('VIDEO_HOVER_INTENT_MS = 120')
    expect(guardSource).toContain('void video.play().catch(() => {})')
    expect(guardSource).toContain('video.currentTime = 0')
  })

  it('removes the native range appearance and only reveals the seek thumb on interaction', () => {
    expect(styleSource).toContain('appearance: none')
    expect(styleSource).toMatch(/slider-thumb[\s\S]*?opacity: 0/)
    expect(styleSource).toContain('seek:hover::-webkit-slider-thumb')
  })

  it('expands a horizontal volume slider from the sound control', () => {
    expect(guardSource).toContain('<OxlycVideoVolumeControl')
    expect(styleSource).toContain('.oxlyc-video-player__volume')
  })
})
