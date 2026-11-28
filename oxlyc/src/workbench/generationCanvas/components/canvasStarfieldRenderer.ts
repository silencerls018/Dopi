// Staggered 5–9 second cycles, with a visible but gradual 25–100% brightness range.
export function starTwinkleStrength(seed: number, time: number): number {
  const period = 5000 + (seed % 9) * 500
  return .25 + .75 * (1 + Math.sin(time / period * Math.PI * 2 + seed * 2.39996)) / 2
}

export function selectTwinklingStars(visibleSeeds: number[], visibility: ReadonlyMap<number, number> = new Map()): Set<number> {
  // Stable ranking avoids reshuffling every frame; quota is based on this viewport,
  // not on the thousands of stars elsewhere in the simulated universe.
  return new Set([...visibleSeeds]
    .sort((a, b) => (visibility.get(b) ?? 0) - (visibility.get(a) ?? 0) || ((a * 2654435761) >>> 0) - ((b * 2654435761) >>> 0))
    .slice(0, Math.round(visibleSeeds.length * .2)))
}

// Cached sprites and depth-positioned fog planes; idle twinkle uses a separate
// cheap overlay, not repeated nebula rendering, projection or depth sorting.
export function createStarfieldRenderer(nebula: boolean) {
  let seed = 43
  const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 }
  const stars = Array.from({ length: 4200 }, (_, seed) => ({
    seed,
    x: (random() - .5) * 5200, y: (random() - .5) * 3600, z: random() * 3600,
    radius: .25 + random() ** 4 * 1.1, tint: random(),
  }))
  const clouds = nebula ? Array.from({ length: 22 }, (_, i) => {
    const texture = document.createElement('canvas')
    texture.width = texture.height = 160
    const ctx = texture.getContext('2d')!
    const data = ctx.createImageData(160, 160)
    const palette = i % 3 === 0 ? [96, 110, 147] : i % 3 === 1 ? [86, 125, 139] : [146, 130, 117]
    for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) {
      const u = (x - 80) / 80, v = (y - 80) / 80
      const density = Math.max(0, fractal(x / 34 + i * 17, y / 34 + i * 7) - .23) ** 1.6
        * Math.max(0, 1 - u * u - v * v) ** 1.9
      const at = (y * 160 + x) * 4
      data.data.set([...palette, Math.min(180, density * 490)], at)
    }
    ctx.putImageData(data, 0, 0)
    const angle = i * 2.39, radius = 220 + random() * 1200
    return { texture, x: Math.cos(angle) * radius, y: Math.sin(angle) * radius * .65,
      z: 300 + i * 153, size: 550 + random() * 600, angle: random() * Math.PI }
  }) : []
  const glow = document.createElement('canvas')
  glow.width = glow.height = 32
  const gc = glow.getContext('2d')!
  const gradient = gc.createRadialGradient(16, 16, 0, 16, 16, 16)
  gradient.addColorStop(0, 'rgba(216,230,255,.5)')
  gradient.addColorStop(.15, 'rgba(170,206,255,.16)')
  gradient.addColorStop(1, 'rgba(170,206,255,0)')
  gc.fillStyle = gradient
  gc.fillRect(0, 0, 32, 32)
  const objects = [...stars, ...clouds]
  let twinkling: Array<{ x: number; y: number; radius: number; alpha: number; color: string; seed: number }> = []
  const render = (ctx: CanvasRenderingContext2D, width: number, height: number, zoom: number, offset: { x: number; y: number }) => {
    twinkling = []
    ctx.fillStyle = '#080b11'
    ctx.fillRect(0, 0, width, height)
    const focal = Math.max(width, height) * .72
    const travel = Math.log(Math.max(.01, zoom)) * 1500
    const visible = objects.map((object) => {
      const z = ((object.z - travel * 2.5) % 3600 + 3600) % 3600 + 90
      const q = focal / z
      const x = width / 2 + wrap(object.x + (offset.x - width / 2) / zoom, 5200) * q
      const y = height / 2 + wrap(object.y + (offset.y - height / 2) / zoom, 3600) * q
      const size = 'size' in object ? object.size * q : 0
      return { object, z, q, x, y, size }
    }).filter(({ x, y, size }) => x + size >= -15 && x - size <= width + 15 && y + size >= -15 && y - size <= height + 15)
    visible.sort((a, b) => b.z - a.z)
    const visibility = new Map<number, number>()
    for (const { object, x, y, q, z } of visible) {
      if (!('seed' in object) || x < 0 || x > width || y < 0 || y > height) continue
      const fade = Math.min(1, Math.max(0, (z - 90) / 300)) * Math.min(1, (3690 - z) / 300)
      visibility.set(object.seed, Math.min(2.1, Math.max(.4, object.radius * q)) * (.22 + object.radius * .58) * fade)
    }
    const selected = selectTwinklingStars([...visibility.keys()], visibility)
    for (const { object, z, q, x, y, size } of visible) {
      const fade = Math.min(1, Math.max(0, (z - 90) / 300)) * Math.min(1, (3690 - z) / 300)
      if ('texture' in object) {
        ctx.save()
        ctx.globalAlpha = fade * .88
        ctx.translate(x, y)
        ctx.rotate(object.angle)
        ctx.drawImage(object.texture, -size / 2, -size / 2, size, size * .78)
        ctx.restore()
      } else {
        const alpha = Math.min(.95, (.22 + object.radius * .58) * fade)
        const radius = Math.min(2.1, Math.max(.4, object.radius * q))
        const color = object.tint > .88 ? '244,214,177' : object.tint < .2 ? '161,195,239' : '219,230,243'
        if (selected.has(object.seed)) {
          // Draw the entire selected star on the animated layer. Keeping a full
          // static star underneath would mask dimming, as in the old additive pass.
          twinkling.push({ x, y, radius, alpha, color, seed: object.seed })
          continue
        }
        if (radius > 1.1) {
          ctx.globalAlpha = alpha
          ctx.drawImage(glow, x - radius * 5, y - radius * 5, radius * 10, radius * 10)
          ctx.globalAlpha = 1
        }
        ctx.fillStyle = `rgba(${color},${alpha})`
        ctx.beginPath()
        ctx.arc(x, y, radius, 0, Math.PI * 2)
        ctx.fill()
      }
    }
  }
  return Object.assign(render, {
    drawTwinkle(ctx: CanvasRenderingContext2D, time: number | null) {
      for (const star of twinkling) {
        const alpha = star.alpha * (time === null ? 1 : starTwinkleStrength(star.seed, time))
        ctx.fillStyle = `rgba(${star.color},${alpha})`
        ctx.beginPath()
        ctx.arc(star.x, star.y, star.radius, 0, Math.PI * 2)
        ctx.fill()
        if (star.radius > 1.1) {
          ctx.globalAlpha = alpha
          ctx.drawImage(glow, star.x - star.radius * 5, star.y - star.radius * 5, star.radius * 10, star.radius * 10)
          ctx.globalAlpha = 1
        }
      }
    },
  })
}

function wrap(n: number, size: number) { return ((n + size / 2) % size + size) % size - size / 2 }
function hash(x: number, y: number) { const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return n - Math.floor(n) }
function noise(x: number, y: number) {
  const a = Math.floor(x), b = Math.floor(y)
  x -= a; y -= b
  x = x * x * (3 - 2 * x); y = y * y * (3 - 2 * y)
  return (hash(a, b) * (1 - x) + hash(a + 1, b) * x) * (1 - y)
    + (hash(a, b + 1) * (1 - x) + hash(a + 1, b + 1) * x) * y
}
function fractal(x: number, y: number) {
  let value = 0, gain = .55
  for (let i = 0; i < 4; i++) { value += noise(x, y) * gain; x = x * 2.1 + 2.7; y = y * 2.1 + 9.3; gain *= .5 }
  return value
}
