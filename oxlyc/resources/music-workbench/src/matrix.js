// The idle record is a decorative mark, separate from the measured audio on the dock.
;(() => {
  const canvas = document.getElementById('ambientMatrix')
  const ctx = canvas.getContext('2d')
  const vinyl = document.createElement('canvas')
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  const { PI, sin, cos } = Math
  const turn = PI * 2
  let w, h, radius, dark, gradient
  let visible = false, frame = 0, last = -Infinity, phase = 0

  // Bake the concentric grooves and iridescent reflections once per size and theme.
  function pressRecord(scale) {
    const r = radius
    vinyl.width = vinyl.height = Math.ceil(2 * (r + 4) * scale)
    const c = vinyl.getContext('2d')
    c.translate(vinyl.width / 2, vinyl.height / 2)
    c.scale(scale, scale)
    const disc = (size, ink, rim = 0) => {
      c.beginPath()
      c.arc(0, 0, size, 0, turn)
      if (rim) { c.strokeStyle = ink; c.lineWidth = rim; c.stroke() }
      else { c.fillStyle = ink; c.fill() }
    }
    const sheen = c.createConicGradient(.54, 0, 0)
    const ramp = ['#161729', '#303357', '#745978', '#333254', '#1b1c34', '#15172b', '#373966',
      '#4c5987', '#222342', '#17192f', '#314461', '#65a5b5', '#3c4d75', '#1f233d', '#121529',
      '#363856', '#565681', '#2d3049', '#161729']
    ramp.forEach((color, i) => sheen.addColorStop(i / (ramp.length - 1), color))
    disc(r, '#121527')
    disc(r - 1, sheen)
    disc(r, '#929cd587', .9)
    for (let d = r - 4, j = 0; d > r * .43; d -= 1.9, j++) {
      disc(d, j % 7 === 0 ? '#060c21cc' : '#080d2466', .8)
      disc(d - .8, j % 10 === 0 ? '#f3f5ff57' : '#cacff72d', .48)
    }
    disc(r * .445, '#111426')
    disc(r * .413, '#a4b3e872', .6)
    const label = c.createLinearGradient(-r * .36, -r * .19, r * .38, r * .25)
    label.addColorStop(0, '#7aebf0')
    label.addColorStop(.32, '#8fbaff')
    label.addColorStop(.63, '#bc9cfb')
    label.addColorStop(1, '#f2a4ce')
    disc(r * .384, label)
    disc(r * .364, '#ffffff4a', .6)
    disc(r * .099, '#171731')
    disc(r * .1, '#fffbffca', 1)
    disc(r * .04, '#393857')
  }

  function paint() {
    if (!w || !h) return
    const r = radius, t = phase
    ctx.clearRect(0, 0, w, h)
    ctx.save()
    ctx.translate(w / 2, h / 2)
    const halo = ctx.createRadialGradient(0, 0, r * .72, 0, 0, r * 1.23)
    halo.addColorStop(0, dark ? '#9681ff39' : '#6961d636')
    halo.addColorStop(1, '#9881ff00')
    ctx.fillStyle = halo
    ctx.fillRect(-w / 2, -h / 2, w, h)
    ctx.strokeStyle = gradient
    ctx.globalCompositeOperation = dark ? 'lighter' : 'source-over'
    for (let k = 0; k < 2; k++) {
      const n = k ? 12 : 24
      for (let j = 0; j < n; j++) {
        const v = j / (n - 1)
        ctx.globalAlpha = (k ? .14 : .31) + .11 * cos(v * turn)
        ctx.lineWidth = k ? .6 : .87
        ctx.beginPath()
        for (let i = 0; i <= 260; i++) {
          const x = i / 260
          const a = (x - .5) * w
          const y = r * sin(PI * x) * (
            (.23 + .35 * v) * sin(x * 5 * PI + v * 3.3 + t + k * 2.1)
            + .29 * cos(x * 9.5 * PI - v * 2.7 - t * .7) + .08 * sin(x * 15 * PI + t))
          ctx.lineTo(a, y)
        }
        ctx.stroke()
      }
    }
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = 'source-over'
    ctx.drawImage(vinyl, -r - 4, -r - 4, r * 2 + 8, r * 2 + 8)
    // Dopi's dot matrix moves around the label. Its speed eases up during analysis.
    ctx.rotate(t * .3)
    for (let i = 0; i < 64; i++) {
      const a = turn * i / 64
      const length = 1.5 + 3.7 * (.5 + .5 * sin(a * 5 + t)) * (.5 + .5 * cos(a * 3 - t * .8))
      for (let j = 0; j < length; j++) {
        const d = (.166 + j * .038) * r
        ctx.fillStyle = '#1a1c43aa'
        ctx.beginPath()
        ctx.arc(d * cos(a), d * sin(a), r * .008, 0, turn)
        ctx.fill()
      }
    }
    ctx.beginPath()
    ctx.arc(0, 0, r * 1.105, 0, turn)
    ctx.strokeStyle = dark ? '#bbaaff48' : '#7061bf4b'
    ctx.lineWidth = .7
    ctx.stroke()
    for (const a of [-1.3, 1.03, 2.51]) {
      ctx.fillStyle = dark ? '#dfdbff' : '#8061d8'
      ctx.beginPath()
      ctx.arc(r * 1.105 * cos(a), r * 1.105 * sin(a), a < 0 ? 2.6 : 1.6, 0, turn)
      ctx.fill()
    }
    ctx.restore()
  }
  function resize() {
    w = canvas.clientWidth
    h = canvas.clientHeight
    if (!w || !h) return
    dark = document.documentElement.dataset.theme === 'dark'
    const scale = Math.min(2, Math.max(1.5, devicePixelRatio))
    canvas.width = Math.ceil(w * scale)
    canvas.height = Math.ceil(h * scale)
    ctx.scale(scale, scale)
    radius = Math.min(h * .4, w * .29)
    gradient = ctx.createLinearGradient(-w / 2, 0, w / 2, 0)
    const colors = dark ? ['#6dedfa00', '#5edbef', '#6b91f7', '#bc90ff', '#ef93dd', '#ffb4a2', '#ffb38000']
      : ['#00789d00', '#118aa7', '#216bde', '#6946d8', '#b94aa7', '#d46460', '#b9471a00']
    colors.forEach((c, i) => gradient.addColorStop(i / 6, c))
    pressRecord(scale)
    paint()
  }
  function tick(time) {
    if (time - last >= 1000 / 30 - 1) {
      const speed = document.body.classList.contains('is-analyzing') ? .9 : .32
      phase += Math.min(60, time - last) * speed / 1000
      last = time
      paint()
    }
    frame = requestAnimationFrame(tick)
  }
  function sync() {
    cancelAnimationFrame(frame)
    if (visible && !document.hidden && !motion.matches) frame = requestAnimationFrame(tick)
    else paint()
  }
  const observer = new IntersectionObserver(entries => { visible = entries.at(-1).isIntersecting; sync() })
  const size = new ResizeObserver(resize)
  const theme = new MutationObserver(resize)
  observer.observe(canvas)
  size.observe(canvas)
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
  document.addEventListener('visibilitychange', sync)
  motion.addEventListener('change', sync)
  window.addEventListener('pagehide', () => {
    cancelAnimationFrame(frame)
    size.disconnect()
    observer.disconnect()
    theme.disconnect()
    document.removeEventListener('visibilitychange', sync)
    motion.removeEventListener('change', sync)
  }, { once: true })
  resize()
})()
