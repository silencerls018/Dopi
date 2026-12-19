/* global document */
// Light Tide is shared by the native music windows and the canvas. It has no playback clock,
// decoder, network requests or frame loop of its own. All times are media seconds.
import { AUDIO_SPECTRUM as spectrum, stripPeaks } from './strip.mjs'
const { PI, sin, cos, pow, abs, min, max, sqrt, exp, floor, ceil, round } = Math,
  tau = 2 * PI
const clamp = (v, a = 0, b = 1) => min(b, max(a, v))
const lerp = (a, b, t) => a + (b - a) * t
const smooth = (v) => clamp(v) ** 2 * (3 - 2 * clamp(v))
const mixSample = (arr, x) => {
  const q = clamp(x) * (arr.length - 1),
    i = floor(q)
  return lerp(arr[i], arr[min(i + 1, arr.length - 1)], q - i)
}

// At most 80 KiB per track. For long recordings, sample short windows rather than
// scanning several minutes of PCM a second time. The full envelope is kept separately.
export function analyzeTide(buffer) {
  const rate = buffer.sampleRate,
    n = buffer.length
  const count = clamp(Math.ceil(buffer.duration * 40), 1, 4096)
  const x = buffer.getChannelData(0),
    y = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : x
  const lo = 1 - exp((-tau * 155) / rate),
    hi = 1 - exp((-tau * min(3500, rate * 0.27)) / rate)
  const out = Array.from({ length: 3 }, () => new Float32Array(count))
  const peak = new Float32Array(count)
  const step = buffer.duration / count
  for (let j = 0; j < count; j++) {
    const bottom = floor((j * n) / count),
      end = min(n, ceil(((j + 1) * n) / count))
    const first = bottom + floor(max(0, end - bottom - 320) / 2),
      last = min(end, first + 320)
    let low = 0, mid = 0, treble = 0, pk = 0
    // Sum band energy per channel so stereo width or reversed polarity can't cancel a beat.
    const channels = x === y ? 1 : 2
    for (let channel = 0; channel < channels; channel++) {
      const samples = channel ? y : x
      let l = 0, h = 0
      for (let k = first; k < last; k++) {
        const a = samples[k]
        l += (a - l) * lo
        h += (a - h) * hi
        low += l * l
        mid += (h - l) ** 2
        treble += (a - h) ** 2
        pk = max(pk, abs(a))
      }
    }
    const len = max(1, last - first) * channels
    out[0][j] = sqrt(low / len)
    out[1][j] = sqrt(mid / len)
    out[2][j] = sqrt(treble / len)
    peak[j] = smooth(pk * 85)
  }
  // Soften transients in time, never advance the playhead or warp the measured peaks.
  for (let ch = 0; ch < 3; ch++) {
    const a = out[ch],
      norm = max(0.004, a.slice().sort()[floor(count * 0.963)])
    const release = 1 - exp(-step / 0.14),
      attack = 1 - exp(-step / 0.032)
    let env = 0
    for (let j = 0; j < count; j++) {
      const z = clamp(a[j] / norm)
      env += (z - env) * (z > env ? attack : release)
      a[j] = env
    }
    out[ch] = blurCurve(a, clamp(round([0.16, 0.19, 0.11][ch] / step), 1, 9))
  }
  const energy = new Float32Array(count)
  for (let j = 1; j < count; j++)
    energy[j] = energy[j - 1] + step * (0.69 + 0.29 * out[0][j] + 0.28 * out[1][j] + 0.13 * out[2][j])
  return { lo: out[0], mid: out[1], high: out[2], energy, presence: blurCurve(peak, clamp(round(0.4 / step), 1, 20)) }
}
function rand(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
}
function makeCanvas() {
  return document.createElement('canvas')
}
const dyes = ['#6cfafa', '#4ab7ff', '#818ffc', '#bf94ff', '#ff84ca', '#ff968b', '#ffce9b']
function halo(col) {
  const c = makeCanvas()
  c.width = c.height = 96
  const q = c.getContext('2d'),
    g = q.createRadialGradient(48, 48, 0, 48, 48, 48)
  for (const [v, a] of [
    [0, 'ff'],
    [0.07, 'bc'],
    [0.21, '55'],
    [0.5, '1a'],
    [1, '00'],
  ])
    g.addColorStop(v, col + a)
  q.fillStyle = g
  q.fillRect(0, 0, 96, 96)
  return c
}
const glints = new Map()
function glow(ctx, x, y, r, col, alpha = 1, ry = r) {
  if (!glints.has(col)) glints.set(col, halo(col))
  ctx.globalAlpha = clamp(alpha)
  ctx.drawImage(glints.get(col), x - r, y - ry, 2 * r, 2 * ry)
}
function blurCurve(a, reach) {
  const b = new Float32Array(a.length)
  for (let j = 0; j < a.length; j++) {
    let p = 0,
      q = 0
    for (let k = -reach; k <= reach; k++) {
      const d = reach + 1 - abs(k)
      q += d
      p += (a[clamp(j + k, 0, a.length - 1)] || 0) * d
    }
    b[j] = p / q
  }
  return b
}
function lamp(ctx, x, y, r, col, gain) {
  glow(ctx, x, y, 36 * r, col, 0.36 * gain)
  glow(ctx, x, y, 8 * r, '#ffffff', 0.75 * gain)
  glow(ctx, x, y, 1.1 * r, '#ffffff', gain, 11 * r)
  glow(ctx, x, y, 10 * r, '#ffffff', gain, 0.75 * r)
  ctx.globalAlpha = clamp(gain)
  ctx.beginPath()
  ctx.arc(x, y, 1.05 * r, 0, tau)
  ctx.fillStyle = '#fff'
  ctx.fill()
}
class TideSurface {
  constructor(canvas) {
    this.el = canvas
    this.c = canvas.getContext('2d', { alpha: true })
    this.aura = makeCanvas()
  }
  prepare(data, screen) {
    this.data = data
    const { compact, light, width, height, pixelRatio, palette } = screen
    const ramp = light ? palette?.light : palette?.dark
    this.tinted = !!ramp
    this.light = light
    this.compact = compact
    this.density = clamp(pixelRatio, 0.5, min(3, max(1, sqrt(3200000 / (width * height)))))
    this.el.width = max(1, round(width * this.density))
    this.el.height = max(1, round(height * this.density))
    this.W = this.width = width
    this.H = height
    this.x0 = 0
    this.y0 = height / 2
    this.amp = compact ? min(36, height * 0.46) : min(this.width * 0.32, height * 0.433)
    this.res = compact ? clamp(round(this.width * 0.65), 96, 450) : clamp(round(this.width * 0.32), 170, 740)
    this.lineCount = compact ? [15, 7, 5, 2] : [48, 17, 11, 5]
    this.c.setTransform(this.density, 0, 0, this.density, 0, 0)
    this.aura.width = ceil(this.W * 0.28)
    this.aura.height = ceil(this.H * 0.28)
    const w = this.width,
      h = this.H,
      y = this.y0,
      x0 = this.x0,
      amp = this.amp
    const gradient = this.c.createLinearGradient(x0, 0, x0 + w, 0)
    const daylight = ['#007d91', '#2662bf', '#6942b9', '#b43277', '#c55b24']
    spectrum.forEach(([t, col], index) => gradient.addColorStop(t, ramp?.[index] ?? (light ? daylight[index] : col)))
    this.gradient = gradient
    const lum = this.c.createLinearGradient(x0, 0, x0 + w, 0)
    const colors = light
      ? ['#007d91', '#1c7bd4', '#3951be', '#8033c1', '#cb3675', '#ba531d']
      : ['#56faff', '#2fc2ff', '#5575fd', '#9c63fc', '#fb6aba', '#ffbb81']
    const strands = ramp ?? colors
    strands.forEach((c, i) => lum.addColorStop(i / (strands.length - 1), c))
    this.cursorInk = ramp?.[2] ?? '#5136ae'
    this.ink = lum
    if (!compact) {
      const lights = palette?.dark ?? dyes
      this.colorFor = x => lights[clamp(floor(x * lights.length), 0, lights.length - 1)]
      const mist = palette?.dark ?? [dyes[0], dyes[1], dyes[3], dyes[4], dyes[6]]
      const seed = rand(883)
      this.dust ??= Array.from({ length: 475 }, () => [seed(), seed() * 2 - 1, seed(), seed(), seed() * tau, seed()])
      this.bg ??= makeCanvas()
      this.bg.width = this.el.width
      this.bg.height = this.el.height
      const bg = this.bg.getContext('2d')
      bg.scale(this.density, this.density)
      bg.globalCompositeOperation = 'lighter'
      for (const [at, dy, rx, ry, color, opacity] of [
        [0.14, 0.1, 0.3, 1.32, mist[0], 0.065],
        [0.34, -0.08, 0.4, 1.85, mist[1], 0.09],
        [0.57, 0, 0.49, 1.95, mist[2], 0.097],
        [0.78, 0.02, 0.36, 1.63, mist[3], 0.059],
        [0.91, 0.04, 0.2, 1.22, mist[4], 0.05],
      ]) {
        glow(bg, x0 + w * at, y + amp * dy, w * rx, color, opacity, amp * ry)
      }
      const r = rand(506)
      for (let i = 0; i < round(1.1 * w); i++) {
        const x = r(),
          dy = (r() - 0.5) * 0.95,
          z = r(),
          rad = 0.24 + 0.62 * z * z
        bg.fillStyle = this.colorFor(x)
        bg.globalAlpha = (0.086 + 0.31 * r()) * clamp(1 - abs(dy) * 1.9) * sin(x * PI)
        bg.beginPath()
        bg.arc(x * this.W, y + dy * h, rad, 0, tau)
        bg.fill()
      }
    }
    const n = this.res
    this.peaks = stripPeaks(data.peak, round(w))
    this.envelope = blurCurve(stripPeaks(data.peak, 254), compact ? 4 : 10)
    this.base = new Float32Array(n + 1)
    this.warp = new Float32Array(n + 1)
    // Draw the baseline once across silent gaps. Overlapping all strands there
    // would saturate it to white, particularly on clips with long silent tails.
    this.runs = []
    let start = -1
    this.grid = Array.from({ length: 4 }, (_, k) => Array.from({ length: this.lineCount[k] }, () => new Float32Array(n + 1)))
    for (let i = 0; i <= n; i++) {
      const u = i / n
      this.base[i] = pow(sin(PI * u), 0.69) * smooth(u * 11) * smooth((1 - u) * 11)
      this.warp[i] = mixSample(this.envelope, u)
      if (this.warp[i] > 0 && start < 0) start = max(0, i - 1)
      if (start >= 0 && (!this.warp[i] || i === n)) {
        this.runs.push([start, i])
        start = -1
      }
    }
  }
  draw(at, total, { still: reduced = false, cursor = true, bands, hold = false }) {
    const D = this.data.profile,
      small = this.compact,
      p = clamp(at / total),
      w = this.width,
      h = this.H
    const X = this.x0,
      Y = this.y0,
      A = this.amp,
      n = this.res,
      step = w / n,
      R = small ? clamp(h / 85, 0.48, 0.75) : clamp(w / 1340, 0.62, 1.5)
    const ctx = this.c
    const phase = hold ? (this.heldPhase ?? p) : p
    this.heldPhase = phase
    const t = reduced ? 0 : D ? mixSample(D.energy, phase) : total * phase
    const env = clamp(mixSample(this.envelope, phase))
    const bass = bands?.[0] ?? (D ? mixSample(D.lo, phase) : env)
    const mid = bands?.[1] ?? (D ? mixSample(D.mid, phase) : env)
    const top = bands?.[2] ?? (D ? mixSample(D.high, phase) : env)
    const b = reduced ? 0.33 : bass,
      m = reduced ? 0.4 : mid,
      treble = reduced ? 0.32 : top
    const motion = t * 0.64,
      beat = 0.91 + 0.098 * b + 0.056 * m
    const xP = X + p * w,
      tail = total * (1 - phase)
    const taper = smooth(tail / min(1.72, total * 0.36))
    const presence = D ? smooth(mixSample(D.presence, phase) * 1.9) : smooth(env * 9)
    const fade = reduced || small ? 1 : 0.075 + 0.925 * min(taper, presence)
    const drift = (x) => pow(max(0, 1 - abs(x - p) * 5.1), 2)
    ctx.globalCompositeOperation = 'source-over'
    ctx.globalAlpha = 1
    ctx.clearRect(0, 0, this.W, h)
    if (!small) ctx.drawImage(this.bg, 0, 0, this.W, h)
    ctx.globalCompositeOperation = this.light ? 'source-over' : 'lighter'
    const lens = R * (0.9 + 0.16 * treble)
    if (!small && !this.light && cursor) glow(ctx, xP, Y, 150 * lens, '#ffffff', 0.026 + 0.019 * b, 126 * lens)
    ctx.strokeStyle = this.ink
    const paths = this.grid
    for (let i = 0; i <= n; i++) {
      const u = i / n,
        g = this.base[i],
        amp = this.warp[i]
      const halo = reduced ? 0 : drift(u),
        power = 0.97 + 0.105 * halo * b
      const e = small ? g ** 0.28 * min(1.2, amp * 1.55) : g ** 0.89 * (0.86 + 0.34 * amp) * smooth(amp * 10)
      const v = A * e * beat * power * fade
      const z = 1.06 * PI * u
      const ph = tau * (1.86 * u - 0.18) - motion + 0.5 * sin(z * 2 + motion * 0.61) + 0.22 * sin(z * 4 - motion * 0.7)
      const bend = 0.7 * sin(z * 3.44 - motion * 0.41) + 0.27 * cos(z * 5.47 + motion * 0.43)
      const hinge = sin(3.12 * z + motion * 0.62 - 1)
      const fold = sin(ph),
        turn = cos(ph)
      const lift = 0.18 * sin(z * 4.15 + motion * 0.7 - 0.32) + 0.12 * sin(z * 2.38 - motion * 0.45 - 0.8)
      const p1 = v * (0.78 * fold + lift + 0.13 * sin(z * 6.2 - motion * 0.89))
      const p2 = v * (0.48 * turn - 0.38 * hinge - lift)
      const p3 = v * (0.47 * bend + lift - 0.14 * fold) + p2 * 0.26
      const p4 = v * (-0.48 * fold - 0.26 * bend + lift)
      const p5 = v * (0.32 * hinge + 0.49 * turn - 0.1 * sin(z * 6.1 - motion)) + p2 * 0.36
      const p6 = v * (0.26 * sin(z * 4.26 + 1.1 + motion * 0.83) - 0.18 * turn) + p1 * 0.84
      const p7 = v * (0.35 * cos(5.14 * z - motion * 0.7) + 0.31 * bend) + p2 * 0.77
      const pull = v * (0.43 + 0.15 * m) * sin(z * 4.3 + motion * 0.54)
      // A curved ruled surface between two independently flowing edges. The
      // normal component changes sign at each twist; the strands never jump.
      for (let k = 0; k < 4; k++) {
        const lines = paths[k],
          L = lines.length
        const from = k === 0 ? p1 : k === 1 ? p3 : k === 2 ? p4 : p6
        const to = k === 0 ? p2 : k === 1 ? p5 : k === 2 ? 0.88 * p1 : p7
        const curl = k === 0 ? pull : k === 1 ? -0.32 * v * turn : k === 2 ? 0.28 * v * hinge : pull * 0.42
        for (let j = 0; j < L; j++) {
          const s = j / (L - 1)
          const a = k === 3 ? s : s * s * (3 - 2 * s)
          const yy = (lerp(from, to, a) + 4 * a * (1 - a) * curl) / A
          const ySafe = abs(yy) < 0.74 ? yy : Math.sign(yy) * (0.74 + 0.32 * Math.tanh((abs(yy) - 0.74) / 0.32))
          lines[j][i] = Y + A * ySafe
        }
      }
    }
    if (small || this.data.overview) {
      ctx.fillStyle = this.gradient
      ctx.globalAlpha = small ? 0.135 : 0.105
      for (let i = 0; i < this.peaks.length; i++) {
        const q = this.peaks[i] * (A - 0.6)
        ctx.fillRect(X + i, Y - q, 0.82, 2 * q)
      }
    }
    // Preserve the selected ink where many quiet strands converge. The glow
    // is added once, after the individual strands are composited.
    if (this.tinted) ctx.globalCompositeOperation = 'source-over'
    for (let k = 3; k >= 0; k--) {
      const lines = paths[k],
        L = lines.length
      for (let j = L - 1; j >= 0; j--) {
        const line = lines[j],
          s = j / (L - 1),
          edge = j === 0 || j === L - 1
        ctx.lineWidth = (edge ? 1.08 : k === 3 ? 0.65 : 0.81) * (small ? 0.86 : clamp(R, 0.86, 1.34))
        ctx.globalAlpha = clamp(
          ([0.54, 0.27, 0.19, 0.14][k] * (0.42 + 0.39 * sin(s * PI) ** 2) + (edge ? (k === 0 ? 0.31 : 0.1) : 0)) *
            (small ? 1.61 : 1) *
            pow(fade, 0.6),
        )
        ctx.strokeStyle = k === 2 ? this.gradient : this.ink
        ctx.beginPath()
        for (const [first, last] of this.runs) {
          ctx.moveTo(X + step * first, line[first])
          for (let i = first + 1; i <= last; i++) ctx.lineTo(X + step * i, line[i])
        }
        ctx.stroke()
      }
    }
    // The diffuse image is downsampled to keep the bloom soft without repeated path blurs.
    if (!this.light) {
      ctx.globalCompositeOperation = 'lighter'
      const a = this.aura.getContext('2d')
      a.clearRect(0, 0, this.aura.width, this.aura.height)
      a.drawImage(this.el, 0, 0, this.aura.width, this.aura.height)
      ctx.globalAlpha = small ? 0.23 : 0.64
      ctx.filter = 'blur(' + round((small ? 2 : 6) * this.density) + 'px)'
      ctx.drawImage(this.aura, 0, 0, this.W, h)
      ctx.filter = 'none'
    }
    if (!small && !this.light) {
      const r = this.dust
      for (let j = 0; j < 475; j++) {
        const [u, dy, l, v, ph, hue] = r[j]
        let x = (u + t * (0.002 + l * 0.009)) % 1
        const k = j % 3,
          line = paths[k][floor(hue * paths[k].length)]
        const y = mixSample(line, x) + dy * abs(dy) * (0.023 + l * 0.38) * A * (0.88 + 0.15 * sin(ph + motion))
        const bright =
          (0.51 + 0.27 * cos(ph + t * (0.4 + v)) + 0.22 * treble) * (0.18 + 0.67 * hue) * this.base[round(n * x)] * fade
        const size = R * (0.38 + 0.83 * v * v)
        ctx.globalAlpha = clamp(bright)
        ctx.fillStyle = this.colorFor(x)
        ctx.beginPath()
        ctx.arc(X + x * w, y, size, 0, tau)
        ctx.fill()
        if (v > 0.82) glow(ctx, X + x * w, y, 4 * size, this.colorFor(x), 0.42 * bright)
      }
      for (let j = 0; j < 16; j++) {
        const [u, , l, , ph, hue] = r[j + 19],
          x = (u + t * 0.026 * (0.5 + l)) % 1,
          k = j % 3
        const y = mixSample(paths[k][j % 2 ? 0 : paths[k].length - 1], x)
        const fire = pow(0.5 + 0.5 * sin(ph + t * (0.72 + l * 0.38)), 3)
        const strength = (0.12 + 0.7 * fire) * (0.84 + 0.43 * treble) * this.base[round(n * x)] * fade
        lamp(ctx, X + x * w, y, R * (0.52 + 0.63 * hue), this.colorFor(x), strength)
      }
    }
    if (this.tinted) ctx.globalCompositeOperation = 'source-over'
    ctx.globalAlpha = small ? 0.65 : 0.26
    ctx.fillStyle = this.gradient
    ctx.fillRect(X, Y - 0.34, w, 0.68)
    ctx.globalAlpha = small ? 0.87 : 0.47
    ctx.fillRect(X, Y - 0.45, w * p, 0.9)
    ctx.globalAlpha = 1
    if (!cursor) return
    if (this.light) {
      ctx.fillStyle = this.cursorInk
      ctx.fillRect(xP - 0.65, Y - A * 0.84, 1.3, A * 1.68)
      ctx.beginPath()
      ctx.arc(xP, Y, 3.65 * R, 0, tau)
      ctx.fill()
      ctx.strokeStyle = '#f8faff'
      ctx.lineWidth = 1.3
      ctx.stroke()
      return
    }
    ctx.globalCompositeOperation = 'lighter'
    const light = ctx.createLinearGradient(xP - 42 * R, 0, xP + 42 * R, 0)
    light.addColorStop(0, '#ffffff00')
    light.addColorStop(0.5, '#ffffff')
    light.addColorStop(1, '#ffffff00')
    ctx.fillStyle = light
    ctx.globalAlpha = 0.94
    ctx.fillRect(xP - 42 * R, Y - 0.42, 84 * R, 0.84)
    const mark = small ? A * 0.92 : A * 0.52
    const streak = ctx.createLinearGradient(0, Y - mark, 0, Y + mark)
    streak.addColorStop(0, '#ffffff00')
    streak.addColorStop(0.42, '#ffffffaa')
    streak.addColorStop(0.58, '#ffffffaa')
    streak.addColorStop(1, '#ffffff00')
    ctx.fillStyle = streak
    ctx.globalAlpha = 0.81
    ctx.fillRect(xP - 0.48, Y - mark, 0.96, 2 * mark)
    glow(ctx, xP, Y, 34 * R, '#ffffff', 0.28, 52 * R)
    glow(ctx, xP, Y, 12 * R, '#ffffff', 0.8, 17 * R)
    lamp(ctx, xP, Y, R * 1.96, '#ffffff', 0.9)
    ctx.fillStyle = '#fff'
    ctx.globalAlpha = 1
    ctx.beginPath()
    ctx.arc(xP, Y, 3.6 * R, 0, tau)
    ctx.fill()
  }
}
// An explicit lifecycle keeps decoding, playback, A/B selection and keyboard controls
// with their host. The same surface can draw into a detached canvas below a ruler.
export function createTideRenderer(canvas) {
  let surface = new TideSurface(canvas)
  let data,
    size,
    dirty = true
  return {
    setData(peaks, profile) {
      const peak = peaks ?? []
      data = { peak, profile, overview: false }
      dirty = true
    },
    resize(width, height, { compact = true, light = false, pixelRatio = 1, overview = false, palette } = {}) {
      if (
        size &&
        size.width === width &&
        size.height === height &&
        size.compact === compact &&
        size.pixelRatio === pixelRatio &&
        size.palette === palette &&
        size.light === light &&
        size.overview === overview
      )
        return
      size = { width, height, compact, light, pixelRatio, overview, palette }
      dirty = true
    },
    draw(at, total, options = {}) {
      if (!surface || !(size?.width > 0 && size?.height > 0)) return
      if (!data) data = { peak: [] }
      if (dirty) {
        data.overview = size.overview
        surface.prepare(data, size)
        dirty = false
      }
      if (!data.peak.length || !Number.isFinite(total) || total <= 0) {
        const ctx = surface.c
        ctx.clearRect(0, 0, size.width, size.height)
        ctx.globalAlpha = 0.46
        ctx.fillStyle = surface.gradient
        ctx.fillRect(0, size.height * 0.5 - 0.5, size.width, 1)
        ctx.globalAlpha = 1
        return
      }
      surface.draw(clamp(at || 0, 0, total), total, options)
    },
    destroy() {
      data = size = surface = null
      canvas.width = canvas.height = 0
    },
  }
}
