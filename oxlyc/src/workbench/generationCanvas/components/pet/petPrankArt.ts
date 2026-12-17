// Illustration coordinates are relative to the centre of a 180 × 122 card.
// All marks live on the temporary pet canvas, including the floating scraps.
type Ink = CanvasRenderingContext2D
const cream = '#fff9e6', pink = '#ff89ad', mint = '#72ffe1', gold = '#ffdb66', lilac = '#c3aeff'
const chalk = [cream, pink, mint, gold, lilac]
const tau = Math.PI * 2
export const progress = (value: number) => Math.max(0, Math.min(1, value))
export const ease = (value: number) => 1 - (1 - progress(value)) ** 3

function stroke(c: Ink, d: string, color: string, width: number, t = 1) {
  if (t <= 0) return
  if (t < 1) c.setLineDash([Math.max(1, 310 * t), 900])
  c.strokeStyle = color
  c.lineWidth = width
  c.stroke(new Path2D(d))
  if (t < 1) c.setLineDash([])
}

export function paw(c: Ink, x: number, y: number, size: number, angle: number, i: number) {
  c.save()
  c.translate(x, y)
  c.rotate(angle)
  c.scale(size, size)
  c.fillStyle = chalk[i % chalk.length]
  c.fill(new Path2D('M-10 7 Q-7 -1 -1 -1 Q4 -2 10 6 C13 16 5 12 0 12 C-5 12 -14 16 -10 7'))
  for (const [dx, dy, r] of [[-13, -2, 3.6], [-6, -9, 4.3], [4, -10, 4.5], [12, -4, 3.5]]) {
    c.beginPath()
    c.ellipse(dx, dy, r, r * 1.32, dx / 25, 0, tau)
    c.fill()
  }
  c.restore()
}

export function tape(c: Ink, x: number, y: number, angle: number, t: number, color = gold) {
  if (t <= 0) return
  c.save()
  c.translate(x, y)
  c.rotate(angle)
  c.scale(ease(t), 1)
  c.fillStyle = color
  c.fill(new Path2D('M-33 -9L30 -9L28 -6L33 -3L29 0L33 4L29 8L-33 9L-28 6L-33 1L-29 -3Z'))
  c.globalAlpha *= .65
  for (let i = -24; i < 30; i += 10) stroke(c, 'M' + i + ' -7l-8 13', cream, 2)
  c.restore()
}

export const doodles = ['cat', 'crown', 'love', 'paws', 'bunny', 'pig', 'patch'] as const
export type Doodle = typeof doodles[number]
export function scribble(c: Ink, design: Doodle | 'portrait', t: number) {
  if (t <= 0) return
  c.save()
  c.shadowColor = '#251631ae'
  c.shadowBlur = 2
  c.shadowOffsetY = 1
  const draw = (d: string, color: string, delay = 0, size = 3.5) =>
    stroke(c, d, color, size, progress((t - delay) * 2.6))
  if (design === 'portrait' || design === 'cat') {
    if (design === 'portrait') {
      draw('M-38 6Q-33 -30 -2 -26Q32 -29 40 1L55 40L39 32Q6 64 -38 33L-53 41Z', lilac)
      draw('M-34 4Q-23 -3 -16 -18L-12 -3L0 -19Q14 -4 32 0 M14 -18l12 11 M26 -20l-12 14', cream, .1)
      draw('M-22 13Q-15 4 -9 13 M10 13Q17 4 24 13', mint, .31)
    } else {
      draw('M-44 -20L-38 -58L-13 -35M12 -36L36 -58L44 -20', pink)
      draw('M-34 -33L-33 -43L-25 -36 M25 -36L32 -44L35 -34', cream, .12, 2)
      draw('M-4 -4a20 18 0 1 0 -40 0a20 18 0 1 0 40 0 M4 -4a20 18 0 1 1 40 0a20 18 0 1 1 -40 0 M-4 -4Q0 -10 4 -4', mint, .21)
      draw('M-28 -15l-6 7M21 -15l-6 7', cream, .31, 2)
    }
    draw('M-10 21Q-5 29 0 21Q6 29 11 20 M-30 17L-55 13M-31 24L-53 29 M31 17L56 13M31 23L56 28', cream, .48, 3)
  } else if (design === 'crown') {
    draw('M-35 -21L-47 -51L-21 -39L-10 -64L6 -44L32 -60L24 -29Q-8 -32 -35 -21Z', gold, 0, 4.6)
    draw('M-27 -17L24 -25 M-52 -30l-13 -6M39 -36l11 -8', cream, .17, 3)
    draw('M0 16C-14 0 -20 32 -39 14Q-38 36 0 23Q35 37 39 14C22 30 13 0 0 16Z', mint, .38, 4)
  } else if (design === 'love') {
    draw('M-37 20C-82 2 -77 -40 -43 -23C-28 -55 12 -26 -37 20ZM28 35C-12 -3 33 -16 36 7C59 -9 67 29 28 35Z', pink, 0, 5)
    draw('M-70 46Q19 -52 70 -38L48 -48M70 -38L53 -22', cream, .4)
  } else if (design === 'bunny') {
    draw('M-24 -16C-59 -86 -13 -70 -8 -21 M10 -22C32 -90 57 -56 25 -12', pink, 0, 5)
    draw('M-34 8L-14 -1L-27 -9 M23 -7L12 1L33 11 M-9 21Q0 30 9 19', cream, .32)
    draw('M-38 16l-6 9m15 -8l-5 10 M34 15l-4 10m15 -8l-5 11', pink, .5)
  } else if (design === 'pig') {
    draw('M-22 13C-22 -7 22 -9 23 13C24 34 -22 32 -22 13Z M-8 10v7M8 10v7', pink, .1, 5)
    draw('M-48 -24Q-72 -60 -28 -40 M35 -39Q77 -55 48 -20', pink)
    draw('M-17 37Q0 45 15 36M-48 4L-55 15 M45 3L39 14', cream, .51)
  } else if (design === 'patch') {
    draw('M-18 -61L-30 -27L4 -5L-9 21L24 42L10 61', cream)
    tape(c, -18, -23, -.32, (t - .2) * 4)
    tape(c, 8, 19, -.67, (t - .52) * 4, lilac)
  } else {
    for (let i = 0; i < 4; i++) paw(c, -60 + 38 * i, 24 - 18 * i + i % 2 * 18,
      ease((t - i * .18) * 4) * 1.15, .4 + i % 2 * .54, i + 1)
  }
  c.restore()
}

export function spill(c: Ink, kind: string, t: number, text: string) {
  if (t <= 0) return
  c.save()
  c.shadowColor = '#211332b0'
  c.shadowBlur = 2
  if (kind === 'video') {
    c.save()
    c.translate(54, 34)
    c.rotate(-.48)
    c.scale(1, ease(t))
    c.fillStyle = '#241d31'
    c.fillRect(-15, 0, 30, 91)
    for (let i = 0; i < 4; i++) {
      c.fillStyle = chalk[i]
      c.fillRect(-10, i * 22 + 3, 20, 18)
      for (const side of [-14, 11]) for (let j = 0; j < 3; j++) c.fillRect(side, i * 22 + j * 7 + 3, 3, 4)
    }
    c.restore()
  } else if (kind === 'audio' || kind === 'text') {
    c.font = 'bold 18px system-ui'
    const notes = kind === 'audio'
    const glyphs = Array.from(notes ? '♪♫♪♬♪♫' : text.replace(/\s+/g, '').slice(0, 9) || 'Aa!?…')
    glyphs.forEach((letter, i) => {
      const p = progress((t - i * .04) * 1.55)
      c.save()
      c.translate(-68 + i * 134 / Math.max(1, glyphs.length - 1),
        notes ? -p * (68 + 22 * Math.sin(i * 2)) : 14 + p * p * (72 + 7 * Math.sin(i * 5)))
      c.rotate(Math.sin(i * 7) * p)
      c.fillStyle = chalk[i % 5]
      c.fillText(letter, 0, 0)
      c.restore()
    })
  }
  c.restore()
}

export function crumbs(c: Ink, t: number, count: number, cookie: boolean) {
  for (let i = 0; i < count; i++) {
    const a = i * 2.4, r = (87 + 32 * Math.sin(i * 5)) * ease(t)
    c.save()
    c.translate(cookie ? 54 + r * .42 * Math.cos(a) : r * 1.24 * Math.cos(a),
      cookie ? -36 + r * .63 * Math.sin(a) + 36 * t * t : r * .9 * Math.sin(a))
    c.rotate(a + t * 4)
    c.fillStyle = cookie ? gold : chalk[i % 5]
    c.fill(new Path2D(i % 4 ? 'M-3 -2L6 0L0 3Z' : 'M0 -9Q0 0 7 0Q0 0 0 9Q0 0 -7 0Q0 0 0 -9'))
    c.restore()
  }
}
