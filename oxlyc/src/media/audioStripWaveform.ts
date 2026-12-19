import { AUDIO_SPECTRUM, drawStrands } from '../../resources/music-workbench/local-player/ui/strip.mjs'
import { AUDIO_WAVEFORM_POINT_LIMIT } from './audioWaveformCache'

export { AUDIO_SPECTRUM, stripPeaks } from '../../resources/music-workbench/local-player/ui/strip.mjs'

// Canvas zoom magnifies the bitmap. Preserve hairlines on 1x screens without redrawing on zoom.
const density = () => Math.max(2, window.devicePixelRatio)

/** WaveSurfer masks the elapsed part with a second canvas. Share its ink across both halves. */
export function stripColors(width: number) {
  const ctx = document.createElement('canvas').getContext('2d')
  const gradient = ctx?.createLinearGradient(0, 0, width * density(), 0)
  for (const [offset, color] of AUDIO_SPECTRUM) gradient?.addColorStop(offset, color)
  const ink = gradient ?? '#bc9cff'
  return { waveColor: ink, progressColor: ink }
}

export function drawStripWaveform([samples]: (Float32Array | number[])[], ctx: CanvasRenderingContext2D, editing: boolean) {
  // The initial, hidden decode is replaced with the bounded stereo envelope before display.
  if (!samples?.length || samples.length > AUDIO_WAVEFORM_POINT_LIMIT) return
  const ratio = density()
  const ink = ctx.fillStyle
  const scale = ratio / Math.max(1, window.devicePixelRatio)
  if (scale > 1) {
    ctx.canvas.width = Math.round(ctx.canvas.width * scale)
    ctx.canvas.height = Math.round(ctx.canvas.height * scale)
    ctx.fillStyle = ink
  }
  const { width, height } = ctx.canvas
  drawStrands(ctx, samples, width, height, ratio, editing)
}
