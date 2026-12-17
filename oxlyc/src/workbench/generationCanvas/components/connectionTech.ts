import type { ConnectionBrush, TechStyle } from './connectionBrush'
import { dot as disk, type Pen, type Ink } from './connectionInk'

const tau = 2 * Math.PI

function enamel(ctx: Pen, lit: string, middle: string, shade: string) {
  const gradient = ctx.createLinearGradient(-4, -8, 4, 8)
  gradient.addColorStop(0, lit)
  gradient.addColorStop(.46, middle)
  gradient.addColorStop(1, shade)
  return gradient
}

function stroke(ctx: Pen, width: number, color: Ink) {
  ctx.strokeStyle = color
  ctx.lineWidth = width
  ctx.stroke()
}

function fill(ctx: Pen, color: Ink) {
  ctx.fillStyle = color
  ctx.fill()
}

function polygon(ctx: Pen, color: Ink, coords: number[]) {
  ctx.beginPath()
  ctx.moveTo(coords[0], coords[1])
  for (let i = 2; i < coords.length; i += 2) ctx.lineTo(coords[i], coords[i + 1])
  ctx.closePath()
  fill(ctx, color)
}

function shine(ctx: Pen, color: string, radius: number) {
  const r = radius
  polygon(ctx, color, [0, -r, .16 * r, -.17 * r, .72 * r, 0, .16 * r, .17 * r, 0, r, -.16 * r, .17 * r, -.72 * r, 0, -.16 * r, -.17 * r])
}

// A shielded chip with a glass die and four banks of exposed pins.
function chip(ctx: Pen, dark: boolean, time: number) {
  const mint = dark ? '#67ffdd' : '#10827a'
  ctx.lineCap = 'butt'
  ctx.beginPath()
  for (let side = 0; side < 4; side++) {
    for (let x = -4.5; x <= 4.5; x += 3) {
      ctx.moveTo(x, 8)
      ctx.lineTo(x, 11.8)
    }
    ctx.rotate(tau / 4)
  }
  stroke(ctx, 2.2, dark ? '#22596a' : '#184051')
  stroke(ctx, 1.3, dark ? '#b6fff1' : '#59e2c3')
  polygon(ctx, '#0a2a37', [-8.3, -5.3, -5.3, -8.3, 6.4, -8.3, 8.3, -6.4, 8.3, 6.4, 6.4, 8.3, -6.4, 8.3, -8.3, 6.4])
  stroke(ctx, 1.25, mint)
  polygon(ctx, '#226577', [-7.5, -5, -5, -7.5, 6, -7.5, 4.9, -6, -4.6, -6, -6, -4.6, -6, 5, -7.5, 6])
  disk(ctx, -5.8, -5.65, .95, '#ffdb8c')
  ctx.fillStyle = '#8bb5b9'
  for (let i = 0; i < 3; i++) ctx.fillRect(1.25 + i * 1.75, 5.9, 1.1, 1.1)
  ctx.fillStyle = enamel(ctx, '#e1fff1', '#41f9c5', '#0981a1')
  ctx.fillRect(-4.7, -4.7, 9.4, 9.4)
  ctx.fillStyle = '#075363'
  ctx.fillRect(-3.55, -3.55, 7.1, 7.1)
  const size = 2.4 + .32 * Math.sin(time * 2.5)
  ctx.fillStyle = '#87ffdb'
  ctx.fillRect(-size, -size, size * 2, size * 2)
  polygon(ctx, '#edfff9', [-size, -size, size, -size, -size, size])
}

// A stationary armoured case surrounds an independently rotating turbine.
function reactor(ctx: Pen, dark: boolean, time: number) {
  const gold = dark ? '#ffc165' : '#a95312'
  disk(ctx, 0, 0, 11, '#221c23')
  stroke(ctx, 1, gold)
  ctx.lineCap = 'butt'
  for (let i = 0; i < 3; i++) {
    ctx.beginPath()
    ctx.arc(0, 0, 9.4, .11, 1.53)
    stroke(ctx, 3, '#98522c')
    stroke(ctx, 1.75, '#ffb355')
    ctx.beginPath()
    ctx.arc(0, 0, 9.4, .11, .6)
    stroke(ctx, 1.75, '#ffe6a8')
    disk(ctx, -2.5, 9, 1, '#f8eee0')
    ctx.rotate(tau / 3)
  }
  disk(ctx, 0, 0, 6.6, enamel(ctx, '#fff2a4', '#ff951a', '#fb4816'))
  ctx.rotate(time * .55)
  for (let i = 0; i < 3; i++) {
    polygon(ctx, '#4c2519', [-1.5, -6.7, 4.6, -4.8, 2.4, .4, 1.25, -2])
    ctx.rotate(tau / 3)
  }
  const heat = .5 + .5 * Math.sin(time * 2.3)
  disk(ctx, 0, 0, 6 + heat, '#ff950c50')
  disk(ctx, 0, 0, 3.3 + heat * .68, '#ffe66d')
  disk(ctx, 0, 0, 2.4, '#fffdf3')
}

function plasma(ctx: Pen, dark: boolean, time: number) {
  disk(ctx, 0, 0, 9, enamel(ctx, '#263f9d', '#242564', '#6615b7'))
  stroke(ctx, 1.15, dark ? '#81ccff' : '#6547e0')
  ctx.save()
  ctx.rotate(.23 + time * .8)
  for (let i = 0; i < 2; i++) {
    ctx.beginPath()
    ctx.arc(0, 0, 11.3, -.67, .65)
    stroke(ctx, 1.5, dark ? '#ac9dff' : '#6440e4')
    disk(ctx, 8.8, -7, 1.45, dark ? '#bff8ff' : '#468af5')
    ctx.rotate(Math.PI)
  }
  ctx.restore()
  const bolt = [2.2, -11.9, 6.9, -11.9, .65, -1.8, 6.5, -1.8, -5.2, 11.8, -1.4, 1.4, -6.4, 1.4]
  polygon(ctx, '#5692ff', bolt)
  stroke(ctx, 2.4, '#458dff')
  fill(ctx, enamel(ctx, '#a0ffff', '#ffffff', '#dac4ff'))
}

function planet(ctx: Pen, dark: boolean, time: number) {
  const gold = dark ? '#ffd792' : '#b97431'
  ctx.rotate(-.43 + .05 * Math.sin(time * .56))
  const ring = (r: number, h: number) => {
    ctx.beginPath()
    ctx.moveTo(-r, 0)
    ctx.quadraticCurveTo(-r, h, 0, h)
    ctx.quadraticCurveTo(r, h, r, 0)
  }
  ring(13.8, -3.4)
  stroke(ctx, 1.25, gold)
  ring(15.2, -4.6)
  stroke(ctx, .5, gold)
  disk(ctx, 0, 0, 9.4, dark ? '#6290ff4a' : '#3754ad2e')
  disk(ctx, 0, 0, 8.3, enamel(ctx, '#e8fcff', '#62a7f6', '#55309d'))
  stroke(ctx, .88, dark ? '#9bd5ff' : '#234999')
  ring(6.6, 1.1)
  stroke(ctx, .9, '#d6faffaa')
  ctx.beginPath()
  ctx.moveTo(-6.6, -4.6)
  ctx.quadraticCurveTo(-1, -2.4, 7.4, -3.6)
  stroke(ctx, 1.3, '#e6ffffb0')
  ctx.beginPath()
  ctx.arc(0, 0, 8.25, -1.17, 2.29)
  ctx.quadraticCurveTo(6.5, 2.8, 3.3, -7.7)
  fill(ctx, '#20145588')
  ctx.beginPath()
  ctx.arc(0, 0, 7.7, -2.91, -1.7)
  stroke(ctx, .85, '#edffff')
  // The near halves of the rings occlude the globe and cast a narrow shadow.
  ring(13.8, 3.4)
  stroke(ctx, 2.6, '#4f346d80')
  stroke(ctx, 1.65, gold)
  stroke(ctx, .7, '#fff6bb')
  ring(15.2, 4.6)
  stroke(ctx, .6, gold)
  disk(ctx, -12.3, 1.85, .9, '#fffdf4')
}

/** Same local artwork for a cable fitting and a node's corner insignia. */
export function techEmblem(ctx: Pen, art: TechStyle, dark: boolean, time: number) {
  ctx.save()
  ctx.lineCap = ctx.lineJoin = 'round'
  if (art === 'circuit') chip(ctx, dark, time)
  else if (art === 'reactor') reactor(ctx, dark, time)
  else if (art === 'plasma') plasma(ctx, dark, time)
  else planet(ctx, dark, time)
  ctx.restore()
}

// Distances along a traced detail are screen pixels from the graph edge's
// origin. Stop at the reveal front even when the front bisects a via or arc.
function trace(ctx: Pen, b: ConnectionBrush, start: number, end: number, limit: number,
  offset: (distance: number, t: number) => number) {
  const last = Math.min(end, b.progress * b.length)
  if (last <= start) return false
  const steps = Math.min(limit, Math.max(8, Math.ceil((end - start) / 4)))
  ctx.beginPath()
  for (let i = 0; i <= steps; i++) {
    const d = Math.min(last, start + (end - start) * i / steps)
    const p = b.at(d, offset(d, (d - start) / (end - start)))
    if (i === 0) ctx.moveTo(p.x, p.y)
    else ctx.lineTo(p.x, p.y)
    if (d >= last) break
  }
  return true
}

// Clip the art to a finite reach either side of the focal point. This also
// keeps a link a million units long from drawing straight chords through bends.
function reach(b: ConnectionBrush, cap: number) {
  const left = Math.min(b.focal * .88, cap)
  const right = Math.min((b.length - b.focal) * .88, cap)
  return { left, right }
}

function circuitRails(ctx: Pen, b: ConnectionBrush, scale: number) {
  const { left, right } = reach(b, 370)
  const mint = b.dark ? '#76ffe0' : '#007869'
  const cyan = b.dark ? '#42cfec' : '#216795'
  const polarity = b.seed(1) < .5 ? -1 : 1
  // The longest bus splits off the spine, fans out from under the package,
  // and rejoins the spine. Shorter copper traces end in exposed plated vias.
  for (let i = 0; i < (b.length < 140 ? 3 : 5); i++) {
    const spur = i > 1
    const side = (i % 2 ? -1 : 1) * polarity
    const start = b.focal - left * [1, .53 + .24 * b.seed(4), .74, 0, 0][i]
    const end = b.focal + right * [.53 + .28 * b.seed(5), 1, 0, .36 + .28 * b.seed(6), .64 + .26 * b.seed(7)][i]
    const height = (spur ? (i === 4 ? 16 : 12.2) : 7.4) * scale
    const lift = Math.min(height, (end - start) * .24)
    const elbow = (spur ? 9 : 14) * scale
    const offset = (d: number) => {
      const arm = Math.abs(d - b.focal)
      const rise = Math.max(0, arm - elbow - (i === 4 ? 11 * scale : 0))
      const spread = Math.min(lift, (i === 4 ? 1 : 4) * scale + rise)
      return side * (spur ? spread : Math.min(spread, d - start, end - d))
    }
    if (!trace(ctx, b, start, end, 72, offset)) continue
    const ink = spur ? cyan : mint
    stroke(ctx, 2.9 * scale, b.dark ? '#5affc520' : '#1884961e')
    stroke(ctx, (spur ? .8 : 1.14) * scale, ink)
    if (spur) {
      const d = i === 2 ? start : end
      b.place(d, pen => {
        disk(pen, 0, 0, 2.6, '#0a3648')
        stroke(pen, .92, ink)
        disk(pen, 0, 0, 1.3, '#ffe798')
      }, { scale, offset: offset(d) })
    }
    const t = (b.time * (.23 + .09 * b.seed(3 + i)) + b.seed(31 + i)) % 1
    const packet = start + t * (end - start)
    b.place(packet, pen => {
      pen.fillStyle = '#126076'
      pen.fillRect(-3.7, -1.6, 7.4, 3.2)
      pen.fillStyle = spur ? '#fff6ba' : '#9effe3'
      pen.fillRect(-3, -.95, 6, 1.9)
    }, { offset: offset(packet), scale, rotate: true })
  }
  b.place(b.focal, pen => techEmblem(pen, 'circuit', b.dark, b.time + b.phase * tau), { scale: scale * 1.12, rotate: true })
}

// Paired armour shells travel away from the hot centreline; the opening
// front follows the same direction as the data, even on a reversed link.
function armour(ctx: Pen, b: ConnectionBrush, scale: number) {
  const { left, right } = reach(b, 236)
  const hot = b.dark ? '#ffb45b' : '#a54811'
  const clock = b.time * .26 + b.phase
  const pulse = b.time ? (clock % 1) * (left + right + 130) - left - 65 : 0
  const heat = (x: number) => Math.exp(-(((pulse - x) / 42) ** 2))
  const start = b.focal - left, end = b.focal + right
  if (trace(ctx, b, start, end, 84, () => 0)) {
    stroke(ctx, 6 * scale, '#85513258')
    stroke(ctx, 3.6 * scale, '#412a27')
    stroke(ctx, 2 * scale, '#ff8117')
    stroke(ctx, .75 * scale, '#ffea99')
  }
  for (const sign of [-1, 1]) {
    const span = sign < 0 ? left : right
    const count = Math.min(sign < 0 ? 3 : 4, Math.max(1, Math.floor(span / 37) + (sign < 0 ? 1 : 0)))
    const room = span - 14 * scale
    if (room < 8) continue
    let base = 14 * scale
    for (let i = 0; i < count; i++) {
      const size = scale * (1 - i * .14)
      const width = Math.min((i === 0 ? 48 : 36 + 8 * b.seed(9 + i + sign)) * size, room / count * .94)
      const d = sign * (base + width / 2)
      base += width + 3.6 * size
      const open = heat(d)
      b.place(b.focal + d, pen => {
        pen.scale(sign * width / 30, size)
        for (const side of [-1, 1]) {
          pen.save()
          pen.scale(1, side)
          pen.translate(0, 2.8 * open)
          const plate = side < 0 ? '#867b79' : '#4b4148'
          polygon(pen, enamel(pen, '#161722', plate, '#212331'), [-15, 1, 11, 1, 15, 5, 9, 6.7, -9, 9, -14, 6])
          stroke(pen, .95, hot)
          polygon(pen, side < 0 ? '#bca57f' : '#82747a', [-14, 1.5, 10, 1.5, 12, 3.6, -10, 3.6])
          polygon(pen, '#151824', [-8, 4.5, 6, 4.5, 2, 6.3, -6, 7.1])
          disk(pen, -10.5, 4.7, .88, '#fff4bf')
          pen.globalAlpha *= .68 + .32 * open
          const colour = open > .58 ? '#fff8ae' : '#ff942f'
          if (i % 2 === 0) {
            for (let n = -4; n <= 2; n += 3) {
              polygon(pen, colour, [n, 4.2, n + 1.5, 4.2, n - .1, 6.8, n - 1.6, 6.8])
            }
          } else {
            polygon(pen, colour, [-6, 5.1, 4, 4.8, 2, 5.7, -5, 6.4])
          }
          pen.restore()
        }
      }, { rotate: true })
    }
    // Separated ferrules taper into the bare power feed.
    if (span - base > 31 * scale) {
      b.place(b.focal + sign * (base + 16 * scale), pen => {
        pen.scale(sign * scale, scale)
        for (let j = 0; j < 3; j++) {
          pen.fillStyle = j ? '#322936' : '#cd712e'
          pen.fillRect(j * 5.3, -5 + j, 3.8, 10 - j * 2)
          pen.fillStyle = '#ffde9a'
          pen.fillRect(j * 5.3, -4.2 + j, 3.8, 1)
        }
      }, { rotate: true })
    }
  }
  b.place(b.focal, pen => {
    disk(pen, 0, 0, 13.6, '#ff7d1435')
    techEmblem(pen, 'reactor', b.dark, b.time + b.phase * tau)
    disk(pen, 0, 0, 5.4 + heat(0) * 5, '#ffbf3154')
    shine(pen, '#ffffff', 4 + heat(0) * 3.6)
  }, { scale: scale * 1.17 })
}

// A travelling field modulates fixed ridges. A single filament blooms
// into fine forks once per cycle without re-rolling the geometry per frame.
function discharge(ctx: Pen, b: ConnectionBrush, scale: number) {
  const cycle = (b.phase + b.time * (.19 + b.seed(1) * .08)) % 1
  const burst = b.time ? Math.exp(-(((cycle - .45) / .054) ** 2)) : .68
  const now = b.time * 2.2 + b.phase * tau
  const left = Math.min(710, b.focal), right = Math.min(710, b.length - b.focal)
  const start = b.focal - left, end = b.focal + right
  const height = (3.1 + burst * 2.6) * scale
  const ridge = (d: number) => {
    const dx = (d - b.focal) / scale
    const u = (d - start) / (end - start)
    const fade = Math.min(1, u * 8, (1 - u) * 8, Math.abs(dx) / 15)
    const lift = .34 + .66 * Math.exp(-Math.abs(dx) / 148)
    const rough = .54 * Math.sin(dx * .39 + b.phase * 12) + .42 * Math.cos(dx * .73 + now * .3)
    const bend = .96 * Math.sin(dx * .077 - now * .43) + .48 * Math.cos(dx * .23 - now)
    return height * fade * lift * (bend + rough)
  }
  const a = b.at(start), z = b.at(end)
  const glow = ctx.createLinearGradient(a.x, a.y, z.x, z.y)
  glow.addColorStop(0, '#5244ff')
  glow.addColorStop(left / (end - start), b.dark ? '#00ccff' : '#0774e9')
  glow.addColorStop(1, '#a828ff')
  if (trace(ctx, b, start, end, 244, ridge)) {
    ctx.save()
    ctx.globalAlpha *= .09
    stroke(ctx, (9 + burst * 8) * scale, glow)
    ctx.globalAlpha *= 2
    stroke(ctx, 6.3 * scale, glow)
    ctx.restore()
    stroke(ctx, 2.9 * scale, glow)
    stroke(ctx, (1 + burst * .55) * scale, b.dark ? '#ddfcff' : '#bafaff')
  }
  const count = Math.min(9, Math.max(3, Math.round((end - start) / 58)))
  for (let i = 0; i < count; i++) {
    const sign = i % 2 ? -1 : 1
    const side = (i % 4 < 2 ? 1 : -1) * (b.seed(9) < .5 ? 1 : -1)
    const span = sign < 0 ? left : right
    const base = i < 2 ? 0 : (.12 + b.seed(10 + i) * .52) * span
    const width = Math.min(.83 * span - base, (39 + b.seed(39 + i) * 93) * scale)
    const anchor = b.focal + sign * base
    const tip = anchor + sign * width
    const drift = b.seed(i + 23) * tau
    const open = (i % 3 === 0 ? 1 : .76) * Math.min(1, width / 34) * (.75 + burst * .5)
    const branch = (d: number) => {
      const t = (d - anchor) / (tip - anchor)
      const arch = i % 3 === 1 ? t : Math.sin(Math.PI * t)
      const jag = Math.sin(d * .46 - drift) * 3.1 + Math.cos(now * .51 + drift) * 3.4
      return ridge(d) + side * scale * open * arch * (10.8 + jag + Math.sin(d * .11) * 3.9)
    }
    if (!trace(ctx, b, Math.min(anchor, tip), Math.max(anchor, tip), 28, branch)) continue
    ctx.save()
    ctx.globalAlpha *= .52 + burst * .48
    stroke(ctx, 3.6 * scale, b.dark ? '#5e54ff48' : '#766cff2f')
    stroke(ctx, 1.65 * scale, side > 0 ? '#793dff' : '#1086ff')
    stroke(ctx, .87 * scale, b.dark ? '#c9f8ff' : '#cccaff')
    if (width > 47) {
      const fork = anchor + sign * width * .42
      const endFork = anchor + sign * width * .82
      const shift = (d: number) => branch(fork) + side * scale * ((d - fork) / (endFork - fork)) * (4.2 + 4 * Math.sin(d * .72))
      if (trace(ctx, b, Math.min(fork, endFork), Math.max(fork, endFork), 12, shift))
        stroke(ctx, .8 * scale, b.dark ? '#94c9ff' : '#7443f5')
    }
    ctx.restore()
    b.place(tip, pen => disk(pen, 0, 0, 1, b.dark ? '#c9f8ff' : '#7739ff'), { offset: branch(tip), scale: scale * (.66 + burst) })
  }
  b.place(b.focal, pen => {
    const flare = pen.createRadialGradient(0, 0, 1, 0, 0, 14)
    flare.addColorStop(0, '#edffff')
    flare.addColorStop(.34, '#28baffb0')
    flare.addColorStop(1, '#593dff00')
    disk(pen, 0, 0, 14, flare)
    shine(pen, '#9bdfff', 13)
    pen.rotate(1.03)
    shine(pen, '#eefbff', 8)
    disk(pen, 0, 0, 2.6, '#fbffff')
  }, { scale: scale * (.8 + burst * .48), angle: now * .15 })
}

function orbit(ctx: Pen, b: ConnectionBrush, scale: number) {
  const reachPx = Math.min(b.length * .35, b.focal * .86, (b.length - b.focal) * .84, 148)
  const gold = b.dark ? '#ffdb9f' : '#a76b20'
  const angle = b.phase * tau + b.time * .57
  const axis = Math.min(17 * scale, reachPx * .19)
  // Both halves share the same distorted ellipse. A moon passes behind the
  // globe on the far half and appears in front of it on the return.
  const ring = (cosine: number, sine: number) => axis * (sine - .49 * cosine)
  const half = (side: number) => {
    const extent = Math.min(1, (b.length * b.progress - b.focal) / reachPx)
    if (extent > -1) {
      const last = Math.acos(-extent)
      const steps = Math.min(64, Math.max(16, Math.ceil(reachPx / 2)))
      ctx.beginPath()
      for (let i = 0; i <= steps; i++) {
        const a = Math.min(last, Math.PI * i / steps)
        const cos = -Math.cos(a)
        const p = b.at(b.focal + reachPx * cos, ring(cos, side * Math.sin(a)))
        ctx.lineTo(p.x, p.y)
        if (a >= last) break
      }
      stroke(ctx, side < 0 ? .7 : .98, side < 0 ? (b.dark ? '#8db2ff88' : '#5467b179') : gold)
    }
    for (let i = 0; i < 2; i++) {
      const a = i ? 3.52 + angle * .76 : angle
      if ((Math.sin(a) < 0 ? -1 : 1) !== side) continue
      const d = b.focal + Math.cos(a) * reachPx
      const offset = ring(Math.cos(a), Math.sin(a))
      b.place(d, pen => {
        const gradient = i ? enamel(pen, '#dbcfff', '#eaffff', '#4d74bc') : enamel(pen, '#ffffcc', '#ffc867', '#8b391f')
        disk(pen, 0, 0, 3.5, gradient)
        stroke(pen, .9, i ? '#91adfa' : gold)
        disk(pen, -1, -1.24, 1, '#fffdf0')
      }, { offset, scale: scale * (i ? .65 : .96) * (side < 0 ? .84 : 1) })
    }
  }
  const { left, right } = reach(b, 365)
  const dust = Math.min(35, Math.max(5, Math.floor(b.length / 17)))
  for (let i = 0; i < dust; i++) {
    const age = (b.seed(7 + i) + b.time * .052) % 1
    const d = b.focal + (age < .5 ? left : right) * (2 * age - 1)
    const offset = (b.seed(56 + i) - .5) * 19 * scale + Math.sin(angle + i) * 1.4
    b.place(d, pen => {
      pen.globalAlpha *= Math.sin(Math.PI * age)
      disk(pen, 0, 0, .5 + b.seed(128 + i) * .85, i % 3 ? gold : b.dark ? '#97c9ff' : '#5362be')
    }, { offset, scale })
  }
  for (const sign of [-1, 1]) {
    const d = b.focal + sign * (sign < 0 ? left : right) * (.52 + .28 * b.seed(sign + 4))
    b.place(d, pen => shine(pen, gold, 5), { offset: sign * 7 * scale, scale: scale * (.76 + Math.sin(angle * 3 + sign) * .21) })
  }
  half(-1)
  b.place(b.focal, pen => techEmblem(pen, 'orbit', b.dark, b.time + b.phase * tau), { scale: scale * 1.3 })
  half(1)
}

export function paintTech(ctx: Pen, art: TechStyle, b: ConnectionBrush): void {
  const scale = Math.min(1, b.length / 83, .79 + b.length / 800) * (.74 + .26 * b.room)
  if (art === 'circuit') circuitRails(ctx, b, scale)
  else if (art === 'reactor') armour(ctx, b, scale)
  else if (art === 'plasma') discharge(ctx, b, scale)
  else orbit(ctx, b, scale)
}
