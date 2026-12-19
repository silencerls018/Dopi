import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const playerSource = fs.readFileSync(path.join(__dirname, 'OxlycVideoPlayer.tsx'), 'utf8')
const nodePreviewSource = fs.readFileSync(path.join(__dirname, '../workbench/generationCanvas/nodes/NodeMediaPreviewDialog.tsx'), 'utf8')
const assetPreviewSource = fs.readFileSync(path.join(__dirname, '../workbench/assets/AssetPreviewDialog.tsx'), 'utf8')
const sharedPreviewSource = fs.readFileSync(path.join(__dirname, 'VideoPreviewDialog.tsx'), 'utf8')
const imagePreviewSource = fs.readFileSync(path.join(__dirname, 'ImagePreviewDialog.tsx'), 'utf8')
const imagePreviewStyles = fs.readFileSync(path.join(__dirname, 'imagePreviewDialog.css'), 'utf8')
const videoStyleSource = fs.readFileSync(path.join(__dirname, '../styles/video-player.css'), 'utf8')
const styleEntrySource = fs.readFileSync(path.join(__dirname, '../styles/index.css'), 'utf8')

describe('shared enlarged video player contract', () => {
  it('replaces native controls in node and asset previews', () => {
    expect(nodePreviewSource).toContain('<VideoPreviewDialog')
    expect(assetPreviewSource).toContain('<VideoPreviewDialog')
    expect(sharedPreviewSource).toContain('<OxlycVideoPlayer')
    expect(nodePreviewSource).not.toMatch(/<video[\s\S]*?controls/)
    expect(assetPreviewSource).not.toMatch(/<video[\s\S]*?controls/)
  })

  it('opens node videos directly in the final transparent fullscreen layer', () => {
    expect(sharedPreviewSource).toContain('fixed inset-0 z-[10020]')
    expect(sharedPreviewSource).toContain('document.body')
    expect(nodePreviewSource).not.toContain('setExpanded')
    expect(nodePreviewSource).not.toContain('requestFullscreen')
  })

  it('keeps enlarged media outside the infinite-canvas DOM event chain', () => {
    expect(nodePreviewSource).toContain('<ImagePreviewDialog')
    expect(nodePreviewSource).toContain('<VideoPreviewDialog')
    for (const source of [imagePreviewSource, sharedPreviewSource]) {
      expect(source).toContain('createPortal(')
      expect(source).toContain('document.body')
      expect(source).toContain('data-canvas-pointer-lock="true"')
      expect(source).toContain('event.stopPropagation()')
    }
    expect(imagePreviewStyles).toMatch(/\.image-preview-dialog\s*\{[^}]*position: fixed;[^}]*inset: 0;[^}]*z-index: 10020;/)
    expect(imagePreviewSource).toContain('onDoubleClick={event =>')
    expect(imagePreviewSource).toContain('event.button !== 0 || drag.current')
    expect(imagePreviewSource).toContain('background: event.target === event.currentTarget')
  })

  it('consumes enlarged-video context menus before they reach the canvas', () => {
    expect(sharedPreviewSource).toContain('onContextMenu={(event) =>')
    expect(sharedPreviewSource).toContain('event.preventDefault()')
    expect(sharedPreviewSource).toContain('event.stopPropagation()')
  })

  it('keeps the player and expanded backdrop transparent', () => {
    expect(playerSource).toContain('bg-transparent object-contain')
    expect(sharedPreviewSource).toContain('overscroll-contain bg-transparent')
    // The video branch delegates its backdrop to VideoPreviewDialog. Audio has its own stage.
    expect(assetPreviewSource).toMatch(/if \(asset\.kind === 'video'\) \{\s*return \(\s*<VideoPreviewDialog/)
  })

  it('closes enlarged node video from letterbox space and keeps close away from the window controls', () => {
    expect(playerSource).toContain('onBlankPointerDown')
    expect(playerSource).toContain('insideRenderedVideo')
    expect(playerSource).toContain('{trailingControl}')
    expect(sharedPreviewSource).toContain('onBlankPointerDown={(event) =>')
    expect(sharedPreviewSource).toContain('trailingControl={(')
    expect(sharedPreviewSource).toContain('data-video-preview-close="true"')
  })

  it('supports direct video gestures, Space to close preview, and current-frame capture', () => {
    expect(playerSource).toContain('togglePlayback()')
    expect(playerSource).toContain('onVideoDoubleClick?.()')
    expect(playerSource).toContain('onCaptureCurrentFrame(seconds)')
    expect(playerSource).toContain("generationCommon.imagePreview.captureCurrentFrame")
    expect(sharedPreviewSource).toContain('useMediaPreviewSpaceClose(onClose)')
    expect(nodePreviewSource).toContain('extractVideoFrameToNode(node, seconds)')
    expect(assetPreviewSource).toContain('extractVideoFrameAssetToNode(asset, seconds)')
  })

  it('uses fixed neutral progress colors that do not inherit the video frame tint', () => {
    expect(styleEntrySource).toContain("@import './video-player.css';")
    expect(videoStyleSource).toContain('rgb(198 201 205 / 94%) 0 var(--video-progress)')
    expect(videoStyleSource).toContain('rgb(103 106 112 / 72%) var(--video-progress) 100%')
    expect(videoStyleSource).not.toContain('rgb(255 255 255 / 72%) 0 var(--video-progress)')
  })
})
