// All motion stays on its own layer, never on the QR pixels.
import type { AuthorContactScene } from './authorContactScene'

export function createStarlightScene(host: HTMLElement): AuthorContactScene {
  const canvas = document.createElement('canvas'),
    context = canvas.getContext('2d')
  if (!context) throw new Error('2D unavailable')
  const c = context
  host.append(canvas)
  let W = 0,
    H = 0,
    px = 0,
    py = 0,
    x = 0,
    y = 0,
    time = 0,
    paused = false,
    raf = 0,
    last = 0,
    seed = 812
  const R = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const dust = Array.from({ length: 390 }, (_, i) => ({
    x: R(),
    y: R(),
    a: R(),
    p: R() * 6.28,
    r: i < 10 ? 1.32 : R() ** 4 * 0.7 + 0.18,
  }))
  const glow = (cx: number, cy: number, r: number, clr: string) => {
    const g = c.createRadialGradient(cx, cy, 0, cx, cy, r)
    g.addColorStop(0, clr)
    g.addColorStop(1, 'transparent')
    c.fillStyle = g
    c.fillRect(cx - r, cy - r, 2 * r, 2 * r)
  }
  const colors = ['#28204b', '#100f2a', '#101635', '#13192d']
  function wave(k: number, u: number, q: number) {
    const t = time * 0.33 + k * 0.9
    const v = u + 0.05 * x + 0.03 * Math.sin(t)
    const sway = 0.021 * Math.sin(u * 7 + t) + 0.035 * y
    if (k === 0)
      return 0.19 + 0.36 * Math.cos(v * 3.6 - 0.37 + q * 0.38) + 0.3 * q + 0.052 * Math.sin(v * 8 + t + q * 2) + sway
    if (k === 1)
      return (
        0.12 +
        0.3 * Math.cos(v * 3.6 - 0.71) +
        0.2 * q +
        q * 0.1 * Math.cos(v * 6.1 + t * 0.5) +
        0.05 * Math.sin(v * 8.8 + t * 0.8) +
        sway
      )
    if (k === 2) return 0.85 - 0.15 * Math.sin(v * 6.6 + t * 0.54) + 0.095 * q * Math.cos(v * 5 - t) + 0.18 * q + sway
    return 0.71 + 0.25 * Math.sin(v * 4.6 + 0.6 + t * 0.4) + 0.15 * q + 0.14 * q * Math.cos(v * 4.2 + t * 0.3) + sway
  }
  function frame() {
    const base = c.createLinearGradient(0, 0, W, H)
    colors.forEach((cl, i) => base.addColorStop(i / 3, cl))
    c.globalAlpha = 1
    c.globalCompositeOperation = 'source-over'
    c.fillStyle = base
    c.fillRect(0, 0, W, H)
    c.globalCompositeOperation = 'lighter'
    glow(W * (0.14 + x * 0.12), H * (0.14 + y * 0.1), W * 0.42, '#2f2365')
    glow(W * (0.85 + x * 0.07), H * (0.25 + y * 0.1), W * 0.32, '#142c69')
    glow(W * (0.59 + 0.12 * Math.cos(time * 0.4)), H * (0.95 + 0.06 * y), W * 0.45, '#34155d')
    glow(W * (0.6 + 0.04 * x), H * wave(1, 0.6, 0.18), W * 0.26, '#3b268a')
    glow(W * (0.68 + 0.03 * x), H * wave(0, 0.68, 0.1), W * 0.16, '#1942ac')
    for (let k = 0; k < 4; k++) {
      const g = c.createLinearGradient(0, 0, W, 0)
      const palette =
        k === 0
          ? ['#281266', '#5e3ddb', '#5b92ff', '#663ca0']
          : k === 1
            ? ['#08081b', '#7c409c', '#7f7dff', '#5bcbff']
            : k === 2
              ? ['#417afa', '#79acf9', '#5b24a4', '#874ee2']
              : ['#15a1cb', '#213d8a', '#8478ff', '#e957db']
      palette.forEach((cl, i) => g.addColorStop(i / 3, cl))
      c.strokeStyle = g
      for (let j = -10; j < 72; j++) {
        const q = (Math.max(0, j) / 71) ** 1.55
        c.lineWidth = j < 0 ? -j * 6 : j === 0 ? 1.1 : j < 7 ? 1.5 : 0.7
        c.globalAlpha = j < 0 ? 0.044 * Math.exp(j * 0.21) : j === 0 ? 0.49 : j < 7 ? 0.088 : 0.119 * (1 - q) + 0.014
        c.beginPath()
        for (let i = 0; i <= 90; i++) {
          const u = i / 90
          const yy = wave(k, u, q) * H
          if (!i) c.moveTo(0, yy)
          else c.lineTo(u * W, yy)
        }
        c.stroke()
      }
      const u = 0.55 + 0.29 * Math.sin(time * 0.32 + 1.5 * k)
      const a = wave(k, u, 0) * H
      c.globalAlpha = 0.86
      glow(u * W, a, 18, '#4d51a7')
      glow(u * W, a, 3, '#dedbff')
    }
    c.fillStyle = '#e1ecff'
    for (const s of dust) {
      const xx = W * s.x + (s.a * 6 + 2) * x + 2 * Math.sin(time * 0.36 + s.p)
      const yy = H * s.y + (s.a * 8 + 2) * y + 1.8 * Math.cos(time * 0.28 + s.p)
      c.globalAlpha = (0.36 + 0.31 * Math.sin(s.p + time * (0.55 + s.a))) * (0.33 + 0.67 * s.a)
      c.beginPath()
      c.arc(xx, yy, s.r, 0, Math.PI * 2)
      c.fill()
      if (s.r > 1.2) {
        glow(xx, yy, 9, '#6183f0')
        c.fillStyle = '#ebfaff'
        c.fillRect(xx - 0.32, yy - 4, 0.64, 8)
        c.fillRect(xx - 4, yy - 0.32, 8, 0.64)
      }
    }
    c.globalAlpha = 1
    c.globalCompositeOperation = 'source-over'
  }
  const resize = () => {
    const d = Math.min(1.75, devicePixelRatio)
    W = host.clientWidth
    H = host.clientHeight
    if (!W || !H) return
    canvas.width = W * d
    canvas.height = H * d
    c.setTransform(d, 0, 0, d, 0, 0)
    frame()
  }
  const tick = (now: number) => {
    if (now - last >= 1000 / 28) {
      const dt = Math.min(0.09, (now - last) * 0.001)
      last = now
      time += dt
      x += (px - x) * Math.min(1, dt * 4)
      y += (py - y) * Math.min(1, dt * 4)
      frame()
    }
    raf = requestAnimationFrame(tick)
  }
  const sync = () => {
    cancelAnimationFrame(raf)
    if (!paused && !document.hidden) {
      last = performance.now()
      raf = requestAnimationFrame(tick)
    }
  }
  const obs = new ResizeObserver(resize)
  obs.observe(host)
  document.addEventListener('visibilitychange', sync)
  resize()
  sync()
  return {
    setPaused(v: boolean) {
      paused = v
      sync()
    },
    setPointer(a: number, b: number) {
      px = a
      py = b
    },
    dispose() {
      obs.disconnect()
      cancelAnimationFrame(raf)
      document.removeEventListener('visibilitychange', sync)
      canvas.remove()
    },
  }
}
