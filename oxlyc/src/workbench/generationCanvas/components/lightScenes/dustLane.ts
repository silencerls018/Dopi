// A small first frame is ready immediately. Build the detailed map a few rows
// at a time on active frames only, so selecting Galaxy never waits on a full
// noise pass and switching away leaves no task behind.
const { floor, exp, max, min, sin } = Math
const clamp = (x: number) => max(0, min(1, x))
const lerp = (a: number, b: number, f: number) => a + f * (b - a)

export function createDustLane(rand: () => number, low: CanvasRenderingContext2D, full: CanvasRenderingContext2D) {
  const tile = new Float32Array(65536)
  for (let i = 0; i < tile.length; i++) tile[i] = rand()
  const noise = (x: number, y: number) => {
    const i = floor(x), j = floor(y), ix = i & 255, nx = i + 1 & 255
    const iy = (j & 255) * 256, ny = (j + 1 & 255) * 256
    const dx = x - i, dy = y - j
    const a = dx * dx * (3 - 2 * dx), b = dy * dy * (3 - 2 * dy)
    return lerp(lerp(tile[ix + iy], tile[nx + iy], a), lerp(tile[ix + ny], tile[nx + ny], a), b)
  }
  const cloud = (x: number, y: number) => {
    let value = 0, amplitude = .51
    for (let i = 0; i < 6; ++i) {
      value += noise(x, y) * amplitude
      const a = 1.64 * x - 1.23 * y + 8
      y = 1.23 * x + 1.64 * y
      x = a
      amplitude *= .51
    }
    return value
  }

  function row(image: ImageData, j: number) {
    const { width, height } = image
    for (let i = 0; i < width; i++) {
      const x = i / height, y = j / height
      const v = y + .45 * (x - .8) - .48 + .04 * sin(x * 7)
      const warp = cloud(x * 3, y * 3) - .5
      const density = cloud(x * 5 + .8 * warp, v * 8 - 2.1 * warp)
      const bright = max(0, density - .24) * 2.5
      const d = v + .2 * warp
      const opacity = exp(-20 * d * d) * bright * bright
      const core = exp(-260 * (d + .014) ** 2) * opacity
      const blue = .48 + .44 * sin(7 * x + density * 2 + d * 8)
      const shadow = clamp(1.4 - .75 * exp(-880 * (d - .04 + .14 * warp) ** 2))
      const q = (i + j * width) * 4
      image.data[q] = 4 + shadow * ((72 - blue * 68) * opacity + 63 * core)
      image.data[q + 1] = 5 + shadow * ((22 + blue * 26) * opacity + 52 * core)
      image.data[q + 2] = 18 + shadow * ((90 + blue * 38) * opacity + 67 * core)
      image.data[q + 3] = 255
    }
  }

  const preview = low.createImageData(100, 62)
  for (let j = 0; j < preview.height; j++) row(preview, j)
  low.putImageData(preview, 0, 0)

  let pixels: ImageData | null = full.createImageData(800, 500)
  let next = 0, blend = 0
  return (dt: number) => {
    if (pixels) {
      const end = performance.now() + 2.5
      do {
        row(pixels, next++)
      } while (next < pixels.height && performance.now() < end)
      if (next === pixels.height) {
        // Put the fine dust into the same buffer without 17,000 separate draws.
        for (let i = 0; i < 17000; i++) {
          const x = floor(rand() * 800)
          const y = floor(250 + (.8 - x / 500) * 215 + (rand() + rand() - 1) * 117)
          if (y < 0 || y >= 500) continue
          const a = .03 + rand() ** 3 * .34, offset = (x + 800 * y) * 4
          for (let k = 0; k < 3; k++) {
            const p = offset + k
            pixels.data[p] = lerp(pixels.data[p], 235 + 10 * k, a)
          }
        }
        full.putImageData(pixels, 0, 0)
        pixels = null
      }
    }
    if (!pixels) blend = min(1, blend + dt * 2.5)
    return blend
  }
}
