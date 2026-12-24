import type { LightPointer, LightRenderer } from './types'
import { createDustLane } from './dustLane'

type Dot = { x: number; y: number; vx: number; vy: number; ox: number; oy: number }
type Wave = { x: number; y: number; start: number }

/** Four deterministic effects. Coordinates and input smoothing belong to the stage. */
export function createMotion(c: CanvasRenderingContext2D, id: 2 | 4 | 6 | 10): LightRenderer {
  const buffers: HTMLCanvasElement[] = []
  let seed = (id + 1) * 4389
  const rand = () => (seed = Math.imul(1664525, seed) + 1013904223 >>> 0) / 4294967296
  const list = <T>(count: number, fn: (i: number) => T) => Array.from({ length: count }, (_, i) => fn(i))
  const { abs, min, max, floor, cos, sin, pow, sqrt, exp, PI } = Math
  const TAU = PI * 2
  const fract = (x: number) => x - floor(x)
  const clamp = (x: number) => max(0, min(1, x))
  const lerp = (a: number, b: number, f: number) => a + f * (b - a)
  function buffer(width: number, height: number) {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas 2D unavailable')
    buffers.push(canvas)
    return ctx
  }
  function fade(c: CanvasRenderingContext2D, x: number, y: number, radius: number, color: string, alpha: number) {
    const gradient = c.createRadialGradient(x, y, 0, x, y, radius)
    gradient.addColorStop(0, 'rgba(' + color + ',' + alpha + ')')
    gradient.addColorStop(1, 'rgba(' + color + ',0)')
    c.fillStyle = gradient
    c.fillRect(x - radius, y - radius, radius * 2, radius * 2)
  }
  function glow(color: string, style: 'disc' | 'point' | 'star' | 'mist') {
    const c = buffer(128, 128)
    const gradient = c.createRadialGradient(64, 64, 0, 64, 64, 64)
    const stops = style === 'disc' ? [[0,.55],[.42,.41],[.57,.43],[.73,.13],[1,0]]
      : style === 'mist' ? [[0,.96],[.24,.62],[.57,.18],[1,0]]
      : [[0,1],[.063,.98],[.10,.55],[.18,.23],[.4,.09],[1,0]]
    for (const [f, a] of stops)
      gradient.addColorStop(f, 'rgba(' + (f === 0 && style === 'star' ? '255,255,253' : color) + ',' + a + ')')
    c.fillStyle = gradient
    c.fillRect(0, 0, 128, 128)
    if (style === 'star') {
      c.globalCompositeOperation = 'lighter'
      c.fillStyle = 'rgba(' + color + ',.78)'
      for (let i = 0; i < 4; i++) {
        c.beginPath()
        c.moveTo(62.5, 64)
        c.lineTo(64, i % 2 ? 10 : 25)
        c.lineTo(65.5, 64)
        c.fill()
        c.translate(64, 64)
        c.rotate(PI / 2)
        c.translate(-64, -64)
      }
    }
    return c.canvas
  }
  function blit(c: CanvasRenderingContext2D, sprite: HTMLCanvasElement, x: number, y: number, rx: number, alpha: number, ry = rx) {
    c.globalAlpha = clamp(alpha)
    c.drawImage(sprite, x - rx, y - ry, rx * 2, ry * 2)
  }

  let mx = .5, my = .5, thrust = 0, distance = 0
  const paint = id === 2 ? highway() : id === 4 ? fireflies() : id === 6 ? lattice() : galaxy()
  return {
    draw(w, h, t, dt, p: LightPointer) {
      mx = p.x
      my = p.y
      thrust = lerp(thrust, p.down ? 1 : 0, 1 - exp(-dt * 5))
      distance += dt * (1 + 3.4 * thrust)
      c.clearRect(0, 0, w, h)
      c.save()
      try { paint(w, h, t, dt, p) } finally { c.restore() }
    },
    destroy() {
      for (const canvas of buffers) {
        canvas.width = 0
        canvas.height = 0
      }
      buffers.length = 0
    },
  }

  function highway(): LightRenderer['draw'] {
    const colors = ['255,38,128', '45,139,255']
    const mist = colors.map(col => glow(col, 'mist'))
    const lights = colors.map(col => glow(col, 'star'))
    const sky = buffer(1600, 900)
    const skyGradient = sky.createLinearGradient(0, 0, 0, 410)
    ;['#030514', '#0a0b24', '#2b1447', '#994769'].forEach((col, i) => skyGradient.addColorStop(i / 3, col))
    sky.fillStyle = skyGradient
    sky.fillRect(0, 0, 1600, 900)
    for (let i = 0; i < 750; i++) {
      sky.fillStyle = 'rgba(216,226,255,' + rand() * .6 + ')'
      sky.fillRect(rand() * 1600, rand() * 340, 1.4, 1.4)
    }
    fade(sky, 680, 392, 370, '255,68,133', .52)
    for (let k = 0; k < 3; k++) {
      sky.fillStyle = ['#281939', '#120f22', '#080919'][k]
      sky.beginPath()
      sky.moveTo(0, 900)
      let noise = 0
      for (let i = 0; i < 1610; i += 4) {
        noise = noise * .94 + rand() * 5 - 2.5
        sky.lineTo(i, 325 + k * 36 - abs(770 - i) * .145 + noise + 16 * sin(i / 53 + k * 5) + sin(i / 130 + k) * 32)
      }
      sky.lineTo(1600, 900)
      sky.fill()
    }
    // The trail positions live on the road, projected through the same bend as the lane markings.
    const trails = list(58, i => ({
      side: i % 2, lane: .115 + ((i >> 1) % 4) * .196 + rand() * .085,
      pos: rand(), speed: .047 + rand() * .052,
      length: .055 + rand() * .22, width: .6 + rand() * 1.9
    }))
    const streaks = list(170, () => ({ x: .05 + rand(), z: rand(), size: rand() }))
    return (w, h, t) => {
      c.drawImage(sky.canvas, w * (-.05 + .085 * (mx - .5)), h * (-.04 + .06 * (my - .5)), w * 1.1, h * 1.1)
      const size = min(w * .62, h * .93)
      const horizon = h * (.402 + .16 * (my - .5))
      const wave = .5 * sin(t * .28) + .22 * sin(t * .7)
      const y = (d: number) => horizon + (h - horizon) * d
      const x = (d: number, lane: number) => w * (.5 + (mx - .5) * (.37 - .28 * d)) + size * (lane * d * 1.16 +
        (1 - d) * (.055 + (.24 + wave * .07) * sin(6.2 * d + wave - .72)))
      const near = 1.025
      const squash = (d: number) => .084 * d / (1.084 - d)
      const f = size / 800
      const sign = (side: number) => side ? 1 : -1
      function path(lane: number, a: number, b: number, height = 0) {
        const count = max(1, Math.ceil(abs(b - a) * 70))
        for (let i = 0; i <= count; ++i) {
          const d = lerp(a, b, i / count)
          c.lineTo(x(d, lane), y(d) - d * size * height)
        }
      }
      function stripe(l: number, r: number, a: number, b: number, color: string, height = 0) {
        c.fillStyle = color
        c.beginPath()
        path(l, a, b, height)
        path(r, b, a, height)
        c.closePath()
        c.fill()
      }
      c.fillStyle = '#04050d'
      c.fillRect(0, horizon, w, h)
      stripe(-1.08, 1.08, 0, near, '#0c0c19')
      stripe(-.05, .05, 0, near, '#03040a')
      c.globalCompositeOperation = 'lighter'
      const phase = distance * .084
      for (let side = 0; side < 2; ++side) {
        const s = sign(side)
        stripe(s * .88, s * .888, 0, near, '#2a273e')
        stripe(s * .053, s * .056, 0, near, '#424363')
        for (let lane = 1; lane < 4; ++lane) {
          for (let i = 0; i < 36; i++) {
            const z = fract(i / 36 + phase)
            stripe(s * (.056 + lane * .204), s * (.064 + lane * .204), squash(z),
              squash(min(1, z + .012)), '#45435b')
          }
        }
        stripe(s * .91, s * .94, 0, near, 'rgba(' + colors[side] + ',.34)', .022)
        stripe(s * .978, s * .985, 0, near, 'rgba(' + colors[side] + ',.88)', .04)
        for (let i = 0; i < 48; i++) {
          const d = squash(fract(i / 48 + phase)), lx = x(d, s), ly = y(d), unit = d * size
          const height = (i % 4 ? .103 : .345) * unit
          c.fillStyle = 'rgba(' + colors[side] + ',.72)'
          c.fillRect(lx, ly - height, max(1, .008 * unit), height)
          blit(c, lights[side], lx, ly - height, unit * .17, 1)
        }
        for (let i = 0; i < 30; i++) {
          const d = (i + 1) / 30
          blit(c, mist[side], x(d, s * .44), y(d), size * .53 * d, .08, size * .24 * d)
        }
        c.globalAlpha = 1
        for (const item of streaks) {
          const d = squash(fract(item.z + phase))
          c.fillStyle = 'rgba(' + colors[side] + ',.11)'
          c.fillRect(x(d, s * item.x), y(d), d * item.size * size * .09, max(.35, f * d))
        }
      }
      c.lineCap = 'round'
      for (const trail of trails) {
        const { side, lane, pos, speed, length, width } = trail
        const s = sign(side)
        const end = fract(pos + s * distance * speed) * 1.34
        if (end > 1 + length + thrust * .14) continue
        const a = squash(max(0, end - length - thrust * .14)), b = squash(min(1, end))
        const widthPx = max(.47, f * width * (.28 + b))
        for (const offset of [0, .046]) {
          const r = (lane + offset) * s
          c.beginPath()
          path(r, a, b, .042)
          for (const [k, opacity] of [[17,.055],[6,.22],[1.9,.9],[.65,.95]]) {
            c.lineWidth = widthPx * k
            c.strokeStyle = 'rgba(' + (k < 1 ? '246,245,255' : colors[side]) + ',' + opacity + ')'
            c.stroke()
          }
          const d = side ? b : a
          blit(c, lights[side], x(d, r), y(d) - d * size * .042, 35 * d * f, .93)
          blit(c, mist[side], x(b, r), y(b) + b * 15 * f, 31 * b * f, .24, 77 * b * f)
          c.globalAlpha = 1
        }
      }
      blit(c, mist[0], x(0, 0), horizon, w * .24, .5, h * .15)
      blit(c, lights[0], x(0, 0), horizon, w * .11, 1, h * .07)
    }
  }
  function fireflies(): LightRenderer['draw'] {
    const fills = ['255,150,66', '255,205,126', '255,242,198', '255,109,65']
    const sparks = fills.map(color => glow(color, 'point'))
    const beads = fills.map(color => glow(color, 'disc'))
    const flares = fills.map(color => glow(color, 'star'))
    const dust = list(1250, i => ({
      x: rand(), y: rand(), z: rand(), radius: rand(), velocity: rand() - .5, curl: rand() * TAU,
      tint: floor(rand() * fills.length), focus: i < 72, group: i % 3
    }))
    const fog = buffer(1000, 600)
    fog.fillStyle = '#09070b'
    fog.fillRect(0, 0, 1000, 600)
    fade(fog, 120, 270, 390, '143,52,26', .31)
    fade(fog, 920, 150, 340, '148,62,24', .21)
    fade(fog, 570, 370, 380, '80,23,28', .2)
    const drift = glow('250,122,31', 'mist')
    return (w, h, t, _dt, p) => {
      c.drawImage(fog.canvas, 0, 0, w, h)
      c.globalCompositeOperation = 'lighter'
      const size = min(w, h)
      const scale = size / 780
      const field: [number, number][] = []
      if (p.active) blit(c, drift, mx * w, my * h, size * .29, .34)
      for (const d of dust) {
        const { z, radius, curl, tint, group } = d
        const u = fract(d.x + t * (.004 + .014 * z))
        const v = d.focus || group === 0 ? fract(d.y - t * (.005 + .02 * z)) :
          .52 - (u - .5) * .57 + (.10 + .1 * group) * sin(u * 5 + t * .22 + group * .9) +
          (d.y - .5) * (.13 + .56 * z) + .025 * cos(t * .52 + 5 * d.y)
        const x = (u * 1.16 - .08) * w + size * (.04 * sin(curl + t * .31) - (mx - .5) * .16 * z * z)
        const y = (v * 1.16 - .08) * h + size * (.046 * cos(curl + t * .44) - (my - .5) * .16 * z * z)
        if (x < -60 || x > w + 60 || y < -60 || y > h + 60) continue
        const dx = mx * w - x, dy = my * h - y
        const near = p.active ? exp(-28 * (dx * dx + dy * dy) / (size * size)) : 0
        const cx = x + dx * near * (p.down ? .98 : .53)
        const cy = y + dy * near * (p.down ? .98 : .53)
        const glint = pow(.5 + .5 * cos(curl * 3 + t * (1.2 + d.velocity)), 3)
        const lum = .52 + .8 * glint + near
        if (d.focus) {
          field.push([cx, cy])
          blit(c, radius > .72 ? flares[tint] : sparks[tint], cx, cy,
            (14 + radius * radius * 29) * scale, lum)
        } else if (z > .90) {
          blit(c, beads[tint], cx, cy, scale * (5 + 43 * radius ** 3), .17 + .34 * glint + near * .3)
        } else if (radius > .62) {
          blit(c, sparks[tint], cx, cy, scale * (7 + 22 * z * z), lum * (.58 + z * .6))
        } else {
          const r = max(.85, (1.5 + radius * 3.4) * scale)
          c.globalAlpha = clamp(lum * .66)
          c.fillStyle = 'rgb(' + fills[tint] + ')'
          c.fillRect(cx, cy, r, r)
        }
      }
      if (p.active) field.push([mx * w, my * h])
      c.strokeStyle = '#ffeabc'
      c.lineWidth = max(.55, scale * .82)
      for (let i = 0; i < field.length; ++i) {
        const [x, y] = field[i]
        for (let j = 0; j < i; ++j) {
          const [u, v] = field[j]
          const r = (x - u) ** 2 + (y - v) ** 2
          const strength = 1 - r / (size * .2) ** 2
          if (strength <= 0) continue
          c.globalAlpha = strength * .31
          c.beginPath()
          c.moveTo(x, y)
          c.lineTo(u, v)
          c.stroke()
        }
      }
    }
  }

  function lattice(): LightRenderer['draw'] {
    const palette = list(32, i => {
      const k = i / 31
      return 'rgb(' + floor(30 + 142 * k ** 2) + ',' + floor(91 + 164 * k) + ',' + floor(99 + 127 * k) + ')'
    })
    const mist = glow('14,177,154', 'mist')
    let width = 0, height = 0, wasDown = false
    const points: Dot[] = []
    const bins = list<Dot[]>(palette.length, () => [])
    const ripples: Wave[] = []
    return (w, h, t, dt, p) => {
      c.fillStyle = '#041014'
      c.fillRect(0, 0, w, h)
      const size = min(w, h)
      const step = max(w / 96, h / 64, 5)
      if (w !== width || h !== height) {
        width = w
        height = h
        points.length = 0
        ripples.length = 0
        for (let j = -2; j <= h / step + 2; j++) {
          for (let i = -2; i <= w / step + 2; i++) {
            points.push({ x: i * step, y: j * step, vx: 0, vy: 0, ox: 0, oy: 0 })
          }
        }
      }
      if (p.down && !wasDown) {
        ripples.push({ x: p.x * w, y: p.y * h, start: t })
        if (ripples.length > 3) ripples.shift()
      }
      wasDown = p.down
      while (ripples.length && t - ripples[0].start > 2.4) ripples.shift()
      const a = w * (p.active ? mx : .5 + .21 * cos(t * .69))
      const b = h * (p.active ? my : .51 + .18 * sin(t * .89))
      blit(c, mist, a, b, .52 * size, .19)
      c.globalAlpha = 1
      for (const bin of bins) bin.length = 0
      const rate = min(.045, dt)
      for (const dot of points) {
        const { x, y } = dot
        const dx = x - a, dy = y - b
        const r = sqrt(dx * dx + dy * dy) + .01
        const d = r / size
        const ring = sin(40 * d - 2.2 * t)
        const force = exp(-d * d * 15)
        const pressure = (ring * 1.3 + (p.down ? 3.2 : .54)) * force
        let sx = dx / r * pressure, sy = dy / r * pressure
        let shine = 0
        for (const wave of ripples) {
          const ex = x - wave.x, ey = y - wave.y, radius = sqrt(ex * ex + ey * ey) + .01
          const age = t - wave.start
          const strength = (1 - age / 2.4) * exp(-450 * (radius / size - age * .72) ** 2)
          shine += strength
          sx += ex / radius * strength * 2.4
          sy += ey / radius * strength * 2.4
        }
        const ripple = sin(x / size * 5 + t * .5) * .17 + .56 - x / w * .14
        const band = exp(-36 * (y / h - ripple) ** 2)
        sy += band * .86 * sin(x / size * 6 + y / size * 8 + t)
        if (dt === 0) {
          dot.ox = sx
          dot.oy = sy
        } else {
          dot.vx = dot.vx * (1 - rate * 13) + (sx - dot.ox) * rate * 230
          dot.vy = dot.vy * (1 - rate * 13) + (sy - dot.oy) * rate * 230
          dot.ox += dot.vx * rate
          dot.oy += dot.vy * rate
        }
        const k = clamp(shine + force * (.74 + ring * .26) + band * .52 + .04)
        bins[floor(k * 31)].push(dot)
      }
      bins.forEach((bin, i) => {
        const radius = max(.65, step * .084) + step * .145 * (i / 31)
        c.fillStyle = palette[i]
        c.beginPath()
        for (const dot of bin) {
          const x = dot.x + dot.ox * step, y = dot.y + dot.oy * step
          c.moveTo(x + radius, y)
          c.arc(x, y, radius, 0, TAU)
        }
        c.fill()
      })
    }
  }
  function galaxy(): LightRenderer['draw'] {
    const low = buffer(100, 62), full = buffer(800, 500)
    const buildDust = createDustLane(rand, low, full)
    seed = 102455
    const colors = ['151,196,255', '255,225,206', '209,165,255', '235,249,255']
    const flares = colors.map(color => glow(color, 'star'))
    const sparks = colors.map(color => glow(color, 'point'))
    const stars = list(2900, i => {
      const angle = rand() * TAU, radius = .045 + .98 * sqrt(rand())
      return { x: radius * cos(angle), y: radius * sin(angle), z: rand(),
        phase: rand() * TAU, bright: rand(), type: i % 4, sparkle: i % 33 === 0 }
    })
    return (w, h, t, dt, p) => {
      const blend = buildDust(dt)
      const left = w * (-.09 + .013 * sin(t * .19) - (mx - .5) * .13)
      const top = h * (-.09 + .019 * cos(t * .19) - (my - .5) * .13)
      if (blend < 1) c.drawImage(low.canvas, left, top, 1.18 * w, 1.18 * h)
      if (blend > 0) {
        c.globalAlpha = blend
        c.drawImage(full.canvas, left, top, 1.18 * w, 1.18 * h)
        c.globalAlpha = 1
      }
      c.globalCompositeOperation = 'lighter'
      const cx = w * (.5 + .23 * (mx - .5)), cy = h * (.5 + .23 * (my - .5))
      const size = min(w, h)
      const scale = size / 780
      const turn = .012 * distance, ca = cos(turn), sa = sin(turn)
      for (const s of stars) {
        const z = fract(s.z + distance * .054)
        const r = size * .74 / (1.08 - z)
        let x = cx + r * (s.x * ca - s.y * sa - .097 * (mx - .5))
        let y = cy + r * (s.x * sa + s.y * ca - .097 * (my - .5))
        if (x < -34 || x > w + 34 || y < -34 || y > h + 34) continue
        if (p.active) {
          const dx = x - mx * w, dy = y - my * h
          const push = exp(-46 * (dx * dx + dy * dy) / (size * size))
          x += dx * push * 1.16
          y += dy * push * 1.16
        }
        const alpha = min(1, z * 10, (1 - z) * 12) * (.62 + .38 * sin(s.phase + t * 2.1))
        const radius = scale * (1.5 + 3 * s.bright) * (.58 + 1.85 * z)
        if (thrust > .035) {
          const stretch = thrust * (.06 + .23 * z)
          c.lineWidth = max(.68, radius * .21)
          c.strokeStyle = 'rgb(' + colors[s.type] + ')'
          c.globalAlpha = alpha * thrust * .74
          c.beginPath()
          c.moveTo(x - (x - cx) * stretch, y - (y - cy) * stretch)
          c.lineTo(x, y)
          c.stroke()
        }
        if (s.sparkle) blit(c, flares[s.type], x, y, 6 * radius, alpha)
        else if (s.bright > .68) blit(c, sparks[s.type], x, y, 2.4 * radius, alpha)
        else {
          c.fillStyle = 'rgb(' + colors[s.type] + ')'
          c.globalAlpha = alpha
          const side = max(.95, radius * .35)
          c.fillRect(x, y, side, side)
        }
      }
    }
  }
}
