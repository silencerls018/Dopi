import { AUDIO_WAVEFORM_POINT_LIMIT } from './audioWaveformCache'

/** Keep transients at their original time and lift quiet passages without normalizing noise to full scale. */
export function stripPeaks(samples: ArrayLike<number>, columns: number): Float32Array {
  const peaks = new Float32Array(columns)
  for (let i = 0; i < columns; i++) {
    const start = Math.floor(i * samples.length / columns)
    const end = Math.max(start + 1, Math.floor((i + 1) * samples.length / columns))
    let peak = 0
    for (let j = start; j < end; j++) peak = Math.max(peak, Math.abs(samples[j] || 0))
    peaks[i] = Math.pow(Math.min(1, peak), 0.64)
  }
  return peaks
}

// Canvas zoom magnifies the bitmap. Preserve hairlines on 1x screens without redrawing on zoom.
const density = () => Math.max(2, window.devicePixelRatio)

export const AUDIO_SPECTRUM = [
  [0, '#78edec'], [.24, '#84c2ff'], [.52, '#bc9cff'], [.78, '#ff9cce'], [1, '#ffcb9e'],
] as const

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
  const columns = Math.max(1, Math.round(width / ratio))
  const peaks = stripPeaks(samples, columns)
  const step = width / columns
  const mid = height / 2
  ctx.strokeStyle = ctx.fillStyle
  ctx.globalAlpha = .42
  ctx.fillRect(0, mid - ratio / 2, width, ratio)
  // Keep the actual peak detail as a translucent core. The contours below follow its envelope.
  ctx.globalAlpha = editing ? .32 : .24
  for (let i = 0; i < columns; i++) {
    const h = peaks[i] * (mid - ratio) * (editing ? 1 : .9)
    if (h > 0) ctx.fillRect(i * step, mid - h, step, h * 2)
  }
  const contour = new Float32Array(columns)
  for (let i = 0; i < columns; i++) {
    let sum = 0
    for (let j = -7; j <= 7; j++) sum += (8 - Math.abs(j)) * (peaks[i + j] || 0)
    // The trim view keeps its fine lines inside the measured peaks, even at hard cuts.
    contour[i] = (mid - ratio) * (editing ? Math.min(peaks[i], sum / 60) : Math.min(1, sum / 44))
  }
  // Opposing strands join the centerline in silence. Only draw once on decode / resize.
  for (let strand = 0; strand < 12; strand++) {
    const t = strand / 11
    ctx.beginPath()
    ctx.moveTo(0, mid)
    for (let i = 0; i < columns; i++) {
      const phase = i * (editing ? .031 : .051)
      const offset = Math.sin(phase + t * 3.8) * 0.8 + Math.sin(phase * 1.52 - t * 1.8) * 0.19
      ctx.lineTo((i + 0.5) * step, mid + contour[i] * offset)
    }
    ctx.lineTo(width, mid)
    ctx.globalAlpha = strand === 0 || strand === 11 ? 1 : .64
    ctx.lineWidth = ratio * (strand === 0 || strand === 11 ? 1.1 : editing ? .82 : .63)
    ctx.stroke()
  }
}
