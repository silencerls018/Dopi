// Used by both the packaged Electron player and the canvas/trim renderer.
// Keep this module independent of the application's bundler and audio decoder.
/** Keep transients at their original time and lift quiet passages without normalizing noise to full scale. */
export function stripPeaks(samples, columns) {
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

export const AUDIO_SPECTRUM = [
  [0, '#78edec'], [.24, '#84c2ff'], [.52, '#bc9cff'], [.78, '#ff9cce'], [1, '#ffcb9e'],
]

// The music lists and canvas use the same ink. Keep each ramp in the same
// direction for both themes so a light/dark switch preserves the track identity.
export const TIDE_PALETTES = [
  { id: 'glacier', name: '冰川',
    dark: ['#5689eb','#45acfa','#3ed4ed','#58dfd3','#93eddc'],
    light: ['#3854ab','#2065bf','#007b9f','#008182','#16796e'] },
  { id: 'amber', name: '琥珀',
    dark: ['#e96687','#fb786a','#ff9b5c','#ffbd6a','#ffdd93'],
    light: ['#a73365','#bc433f','#bd5927','#a96216','#90621b'] },
  { id: 'iris', name: '鸢尾',
    dark: ['#f194cf','#cf78eb','#a379fa','#807bfb','#77b3ff'],
    light: ['#b63679','#9841ac','#7642c3','#5249bb','#395fb2'] },
  { id: 'jade', name: '青玉',
    dark: ['#25bac2','#40d7ae','#74daa1','#b4d980','#efda8c'],
    light: ['#007487','#008270','#268258','#537d3c','#896921'] },
]


// Geometry is measured in canvas units. The caller controls the pixel density,
// color ramp, and clipping, so only the waveform's envelope is shared.
export function drawStrands(ctx, samples, width, height, ratio, editing) {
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
