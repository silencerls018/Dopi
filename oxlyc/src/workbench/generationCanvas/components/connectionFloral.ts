import type { ConnectionBrush, FloralStyle } from './connectionBrush'
import { paintWhimsy } from './connectionWhimsy'
import { dot, mark, silk, type Pen } from './connectionInk'
import { leaf, petal, rose, sakura } from './connectionFloralEmblems'

// Small terminal buds share the same calyx. The rose is tightly rolled,
// while the cherry bud has a lighter translucent lip and shorter sepals.
function bud(c: Pen, cherry: boolean) {
  const ink = cherry
    ? silk(c, -14, -2, '#fff1ee', '#ff9dba', '#b93c71')
    : silk(c, -14, -2, '#ff9471', '#ee2045', '#600d32')
  mark(c, 'M0 -1C-6 -3 -4 -8 -1 -13Q.5 -12 1 -15C3 -10 8 -5 0 -1Z',
    ink, cherry ? '#bd547a' : '#9a1731', .65)
  mark(c, 'M-3 -5C-5 -9 -2 -12 1 -13C-1 -11 1 -7 -3 -5Z', cherry ? '#ffe2da' : '#f13a52')
  mark(c, 'M-4 -6Q1 -7 2 -11M-1 -12L.7 -13', null, '#ffcfb1', .85)
  mark(c, 'M0 1Q-5 -2 -6 -6L-2 -4L-1 -7Q0 -4 1 -3L5 -6Q4 -2 0 1Z',
    cherry ? '#aa3b64' : '#246450', cherry ? '#88334b' : '#3e7553', .6)
  mark(c, 'M0 0Q-4 -3 -5 -5M0 0Q3 -3 4 -4', null, cherry ? '#feae91' : '#d3dc78', .55)
}

// One open bloom. The dark underpainting, outward-curled skirt and little
// translucent edges surround the same rolled heart as the small node seal.
function openRose(c: Pen, dark: boolean, bloom: number, lift: number) {
  const skirt = 'M-13 -3C-16 -9 -8 -13 -5 -12Q0 -17 5 -12C12 -14 15 -6 13 -4C18 1 13 8 11 8Q10 14 4 13Q-2 17 -6 12C-13 14 -14 8 -13 5Q-17 2 -13 -3Z'
  c.save()
  c.translate(.6, 1.8)
  mark(c, skirt, dark ? '#33031585' : '#68112c47')
  c.restore()
  mark(c, skirt, silk(c, -14, 14, '#ff966c', '#cf0735', '#600e2f'), dark ? '#ffb498' : '#8a1530', .68)
  mark(c, 'M-14 2Q-10 -1 -13 -6C-9 -12 -2 -11 -3 -13Q2 -13 6 -10Q13 -9 11 -5C18 1 8 13 3 11Q-3 15 -5 10Q-13 10 -14 2Z', '#7b0029')
  mark(c, 'M-13 5Q-10 11 -5 9Q-3 11 0 12Q-4 14 -8 12Q-14 12 -13 5Z M7 -11Q14 -10 12 -5L9 -7Z',
    silk(c, -12, 12, '#ffb47f', '#e40f35', '#b50c36'), '#ff7362', .75)
  c.save()
  // A partly opened flower has a high, tight centre nested behind the lip
  // of the lower petal. The rolled centre opens out as the stem reaches it.
  c.translate(0, -2.4 * (1 - bloom))
  c.rotate(lift)
  c.scale(.85 + .22 * bloom, .71 + .36 * bloom)
  rose(c, false)
  c.restore()
  mark(c, 'M-13 -3Q-10 -12 -5 -9M-4 -12Q1 -15 4 -12M9 -4Q14 -2 12 3M-9 10Q-5 12 -1 10',
    null, '#ffd6a5', .78)
  mark(c, 'M-10 3C-3 9 1 4 8 7Q4 7 3 10C-1 13 -9 9 -10 3Z',
    silk(c, 4, 11, '#ff665a', '#e92333', '#8f052c'), '#ff8577', .75)
  dot(c, -6, 6.5, 1.2, '#99042f')
  dot(c, -6.2, 6, .8, '#fff3d7')
}

// The slender shoot crosses the main stem, then tapers away. Keeping the
// sampled span short avoids straight chords on extremely long links.
function shoot(c: Pen, b: ConnectionBrush, cherry: boolean, side: number) {
  const { length, focal, seed, progress } = b
  if (length < 74) return
  const span = Math.min(310, length * (.48 + .22 * seed(2)))
  const start = Math.max(7, Math.min(length - span - 7, focal - span * (.32 + seed(3) * .38)))
  const end = Math.min(start + span, progress * length)
  if (end <= start) return
  const width = Math.min(1, length / 225) * (.45 + .55 * b.room)
  const segments = Math.ceil((end - start) / 4)
  c.beginPath()
  for (let i = 0; i <= segments; i++) {
    const d = start + (end - start) * i / segments
    const t = (d - start) / span
    const curl = cherry ? 8 * Math.sin(3.8 * t) : 7 * Math.sin(8.4 * t + seed(4))
    const p = b.at(d, side * width * Math.sin(Math.PI * t) * curl)
    c.lineTo(p.x, p.y)
  }
  c.strokeStyle = cherry ? (b.dark ? '#d88188' : '#8a4252') : (b.dark ? '#96072f' : '#861438')
  c.lineWidth = 1.65
  c.stroke()
  c.strokeStyle = cherry ? '#ffdab198' : '#ffc989cb'
  c.lineWidth = .72
  c.stroke()
}

function thorn(c: Pen) {
  mark(c, 'M-5 0Q-1 -1 3 -8Q.5 -2 4 .2Q1 1 -5 0Z',
    '#ae0a33', '#e84851', .62)
  mark(c, 'M-3 -.5Q0 -1 2 -6', null, '#ffb993')
}

// Positive local X points away from the full rose. The bud and two unequal
// leaflets all grow from the fork, which bends as a single unit in the breeze.
function briar(c: Pen, sway: number, withBud: boolean) {
  c.rotate(sway * .05)
  mark(c, 'M0 1C20 -3 25 -16 46 -13C26 -20 16 -4 0 -1Z M25 -11Q34 -11 41 -2Q32 -9 22 -9Z',
    '#a81640', '#c52d3b')
  mark(c, 'M2 -1C19 -5 26 -17 43 -14M24 -10Q36 -11 40 -3', null, '#ffb16d', .65)
  c.save()
  c.translate(16, -6)
  c.rotate(-.9 + .12 * sway)
  c.scale(1.1, .95)
  leaf(c)
  c.restore()
  c.save()
  c.translate(39, -3)
  c.rotate(1.03 - .14 * sway)
  c.scale(.81, .75)
  leaf(c)
  c.restore()
  c.translate(45, -13.6)
  c.rotate(withBud ? 1.06 + .07 * sway : -.13)
  if (withBud) bud(c, false)
  else leaf(c)
}

// A woody spring twig with a small spur, slim leaf bracts and a staggered
// pair of flowers in three-quarter view.
function spray(c: Pen, dark: boolean, sway: number, pair: boolean) {
  c.rotate(.04 * sway)
  mark(c, 'M0 1Q8 0 21 -8L33 -9L45 -15L57 -16L45 -16L32 -11L21 -11Q10 -4 0 -1Z M16 -8Q23 -17 28 -18Q21 -13 18 -7Z M33 -9Q40 -8 46 -2Q38 -6 31 -9Z',
    dark ? '#97485d' : '#733543', dark ? '#bf7079' : '#a35a70')
  mark(c, 'M1 -.8L18 -9L24 -9M35 -11L44 -15L52 -16M34 -9L44 -4',
    null, dark ? '#ffd496' : '#e69c78', .75)
  mark(c, 'M23 -10Q25 -19 33 -22Q31 -14 23 -10Z M41 -13Q48 -9 54 -11Q46 -15 41 -13Z',
    silk(c, -23, -10, '#e3da7c', '#cc8355', '#a62e51'))
  c.save()
  c.translate(55, -16)
  c.rotate(1.19)
  c.scale(.72, .72)
  bud(c, true)
  c.restore()
  c.save()
  c.translate(29, -16)
  c.rotate(.19 * sway)
  c.scale(.86, .76)
  sakura(c, dark)
  c.restore()
  c.translate(45, -3)
  if (pair) {
    c.rotate(.4 - .11 * sway)
    c.scale(.68, .62)
    sakura(c, dark)
  } else {
    c.rotate(2.36)
    c.scale(.64, .62)
    bud(c, true)
  }
}

function cherrySprig(c: Pen, dark: boolean, sway: number) {
  mark(c, 'M0 1Q4 -5 9 -10L16 -11L19 -20M-1 0Q-8 -4 -10 -12L-17 -15',
    null, dark ? '#cd7184' : '#894254', 1.35)
  c.save()
  c.translate(-16, -15)
  c.rotate(-1.36)
  c.scale(.88, .78)
  bud(c, true)
  c.restore()
  c.save()
  c.translate(15.5, -12.5)
  c.rotate(-.37 + sway * .15)
  c.scale(.96, .73)
  sakura(c, dark)
  c.restore()
  c.translate(-11, -6)
  c.rotate(.38 + sway * .1)
  c.scale(.83, .78)
  sakura(c, dark)
}

// Fall in screen space, including on reversed or vertical wires. Fade both
// ends of the cycle so that drift never snaps back to the parent branch.
function drift(b: ConnectionBrush, anchor: number, cherry: boolean, key: number, scale: number) {
  const u = (b.time / (4.7 + b.seed(key) * 2) + b.seed(key + 1)) % 1
  const fall = Math.sin(Math.PI * u)
  const spin = Math.PI * (u * 2.8 + b.seed(key + 2))
  const wind = (b.seed(key + 3) > .5 ? 1 : -1) * (26 * u + 9 * Math.sin(7 * u))
  b.place(anchor, c => {
    c.globalAlpha *= Math.min(1, fall * 1.25)
    c.translate(wind * scale, (u * 42 + 5) * scale)
    c.rotate(spin)
    c.scale((.4 + .4 * Math.cos(spin) ** 2) * scale, .68 * scale)
    if (cherry) petal(c, '#ffa8c7', b.dark ? '#ffdfef' : '#dc6197')
    else mark(c, 'M0 1C-5 -4 -8 -12 -2 -11Q3 -10 5 -13Q9 -7 0 1Z',
      silk(c, -12, 0, '#ff8565', '#ed2850', '#921233'), '#ff988b', .65)
  })
}

function botanical(c: Pen, b: ConnectionBrush, cherry: boolean) {
  const { length, focal, dark, place, seed, time, room } = b
  const side = seed(6) > .5 ? 1 : -1
  const sway = Math.sin(time * 1.47 + b.phase * 6.28)
  const scale = Math.min(1, length / 66) * (.73 + .27 * room)
  const reach = Math.min(1, length / 220) * (.36 + .64 * room)
  shoot(c, b, cherry, side)

  // Compose one dominant fork and a smaller counterweight. The longer
  // clear interval carries more detail. Keep the terminal sockets quiet.
  for (const direction of [-1, 1]) {
    const span = direction === 1 ? length - focal : focal
    const main = direction === (seed(0) < .5 ? 1 : -1)
    const key = direction === 1 ? 7 : 17
    const flip = direction * side
    const breeze = Math.sin(time * 1.24 + seed(key) * 6.28)
    const k = Math.min(reach, Math.max(0, (span - 18) / 80)) * (main ? 1 : .68)
    const root = focal + direction * Math.min(main ? 14 : 25, span * .24)
    if (k > .08) place(root, pen => {
      pen.scale(direction, flip * (.82 + seed(key + 3) * .4))
      pen.rotate(main ? -.04 : -.21)
      if (cherry) spray(pen, dark, breeze, main)
      else briar(pen, breeze, main)
    }, { rotate: true, scale: k })
    if (span > 119) {
      const far = focal + direction * span * (.49 + .18 * seed(key + 1))
      const size = (.58 + .37 * seed(key + 2)) * reach * Math.min(1, (span - 119) / 68)
      place(far, pen => {
        pen.scale(direction, -flip * (.76 + seed(key + 4) * .34))
        pen.rotate(.23 * (seed(key + 6) - .75))
        if (cherry) spray(pen, dark, -breeze, false)
        else briar(pen, -breeze, !main)
      }, { rotate: true, scale: size })
      if (cherry) drift(b, far + direction * 30 * size, true, key + 5, size)
    }
    // New thorns open in the gaps at higher zoom, without redistributing
    // the established ones (the wire also stretches as the pet walks).
    const sites = [.68, .26, .88, .47, .11]
    for (const [i, site] of sites.entries()) {
      const growth = Math.min(1, (span - 23 - i * 77) / (i ? 44 : 12))
      if (growth <= 0) break
      const t = site + .13 * (seed(32 + key + i) - .5)
      const d = focal + direction * (12 + (span - 22) * t)
      const turn = (i % 2 === 0 ? -flip : flip) * direction
      const size = (.72 + .47 * seed(64 + key + i)) * scale * growth
      if (!cherry) place(d, thorn, { rotate: true, angle: turn < 0 ? Math.PI : 0, scale: size })
      if (i % 2) place(d - direction * 12, pen => {
        pen.scale(direction, turn)
        pen.rotate(.22 + .15 * breeze)
        if (cherry) bud(pen, true)
        else leaf(pen)
      }, { rotate: true, scale: size * .83 })
    }
  }
  if (length > 92 && !cherry) place(focal, pen => {
    pen.scale(1, side)
    mark(pen, 'M0 0Q-12 -6 -23 -1Q-10 -2 0 3Q18 3 24 0Q17 1 0 0Z', '#395e47')
    for (const sign of [-1, 1]) {
      pen.save()
      pen.scale(sign, -sign)
      pen.translate(10, 1)
      pen.rotate(.17 + sway * .08)
      leaf(pen)
      pen.rotate(-.86)
      pen.scale(.86, .92)
      leaf(pen)
      pen.restore()
    }
  }, { rotate: true, scale: Math.min(1.08, length / 135) * scale })
  if (cherry) place(focal, pen => {
    pen.scale(1, side)
    cherrySprig(pen, dark, sway)
  }, { rotate: true, scale: Math.min(1, length / 145) * scale })
  const bloom = .22 + .78 * seed(6)
  place(focal, pen => {
    if (cherry) sakura(pen, dark)
    else {
      const open = Math.min(1, Math.max(0, (b.progress - focal / length) * 4))
      pen.scale(1, .81 + .19 * bloom)
      openRose(pen, dark, bloom * open, (seed(24) - .5) * 1.8 + .28 * (1 - open))
    }
  }, {
    angle: .94 * (seed(28) - .5) + .055 * sway,
    scale: scale * (cherry ? 1.13 : .85 + .25 * bloom) * (1 + .022 * sway),
  })
  if (length > 140) drift(b, focal, cherry, 89, reach * Math.min(1, (length - 140) / 76))
}

export function paintFloral(ctx: Pen, art: FloralStyle, brush: ConnectionBrush): void {
  if (art === 'rose' || art === 'sakura') botanical(ctx, brush, art === 'sakura')
  else paintWhimsy(ctx, art, brush)
}
