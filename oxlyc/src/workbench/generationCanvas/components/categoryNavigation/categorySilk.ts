// Use the same crossing waves as the interactive preview. All geometry is in
// local CSS pixels. Recompute the gradient and end curves only on resize.
export function createSilk(ribbon: HTMLCanvasElement, orbit: HTMLCanvasElement, dark: boolean) {
  const c = ribbon.getContext('2d')
  const swirl = orbit.getContext('2d')
  if (!c || !swirl) return
  const style = getComputedStyle(ribbon)
  const color = (key: string) => style.getPropertyValue('--flow-' + key).trim()
  const aqua = color('aqua'), iris = color('iris')
  const w = ribbon.clientWidth, h = ribbon.clientHeight
  if (!w || !h) return
  for (const surface of [ribbon, orbit]) {
    // Supersample fine strands, but cap the backing surface on high DPI displays.
    surface.width = surface.clientWidth * 2
    surface.height = surface.clientHeight * 2
  }
  c.scale(2, 2)
  swirl.scale(2, 2)
  const grad = c.createLinearGradient(0, 0, w, 0)
  grad.addColorStop(0, aqua)
  grad.addColorStop(.46, iris)
  grad.addColorStop(.88, color('rose'))
  grad.addColorStop(1, dark ? '#ffd6a9' : '#a96221')
  const fill = c.createLinearGradient(0, 6, 0, h)
  fill.addColorStop(0, color('panel'))
  fill.addColorStop(1, color('deep'))
  const plate = new Path2D()
  plate.moveTo(15, h * .51)
  plate.bezierCurveTo(36, -4, w * .27, 18, w * .58, 11)
  plate.bezierCurveTo(w * .83, 6, w - 25, 0, w - 15, 34)
  plate.bezierCurveTo(w - 18, h + 5, w * .75, h - 31, w * .45, h - 18)
  plate.bezierCurveTo(w * .09, h - 12, 20, h - 16, 15, h * .51)

  const columns = Array.from({ length: Math.ceil((w - 8) / 1.6) }, (_, i) => {
    const x = 4 + i * 1.6
    const ends = 21 * (Math.exp(-(((w - 3 - x) / 32) ** 2)) + Math.exp(-(((x - 2) / 24) ** 2)))
    return { x, u: x / w, y: h - 19 - ends, weight: 0, phase: 0 }
  })

  return (t: number, center: number | null) => {
    c.clearRect(0, 0, w, h)
    c.globalAlpha = .92
    c.fillStyle = fill
    c.fill(plate)
    c.strokeStyle = grad

    // A shallow counter-current above the icons keeps the labels clear.
    for (let j = 0; j < 12; j++) {
      const s = j / 11
      const lift = Math.sin(t * .55 + s * 2.4) * 2
      c.lineWidth = j === 0 ? 1.02 : .59
      c.globalAlpha = (j === 0 ? .64 : .09 + .17 * s) * .86
      c.beginPath()
      c.moveTo(3 + s * 7, 50 + s * 4)
      c.bezierCurveTo(30 + s * 13, 7 - s * 18, w * .26, -7 + s * 22 - lift, w * .54, 10 + s * 4 + lift)
      c.bezierCurveTo(w * .83, 21 - s * 18 + lift, w - 42, -12 + s * 18, w - 4, 43 + s * 7)
      c.stroke()
    }

    // The lower strands separate and cross along the entire bar. A local
    // disturbance follows the active orb, including during category changes.
    for (const col of columns) {
      const dx = center == null ? 10 : (col.x - center) / 51
      col.weight = Math.abs(dx) < 3 ? Math.exp(-dx * dx) : 0
      col.phase = dx * 4 + t * 1.18
    }
    for (let j = 0; j < 15; j++) {
      const s = j / 14, b = s * 2 - 1
      const phase = s * 1.5 + t * .4, twist = t * .5 + s * .7
      c.beginPath()
      for (const col of columns) {
        const y = col.y + 2 * Math.sin(9 * col.u + phase) + b * 4.2 * Math.cos(11 * col.u + twist)
          + col.weight * (4 + 5 * Math.sin(col.phase + s * 2.8) + 5 * b)
        c.lineTo(col.x, y)
      }
      c.globalAlpha = .86 * (j === 4 ? .89 : .17 + .14 * s)
      c.lineWidth = j === 4 ? 1.3 : .75
      c.stroke()
    }
    if (center == null) return
    swirl.clearRect(0, 0, 118, 80)
    swirl.save()
    swirl.translate(59, 25)
    swirl.rotate(-.35)
    for (let j = 0; j < 9; j++) {
      const angle = .63 * t + j * .25
      swirl.beginPath()
      swirl.ellipse(0, 0, 22 + j * .78, 17 + j * .49, .024 * j, angle, angle + Math.PI * 1.16)
      swirl.lineWidth = j === 3 ? 1 : .63
      swirl.globalAlpha = (j === 3 ? .73 : .18) * .86
      swirl.strokeStyle = j < 5 ? aqua : iris
      swirl.stroke()
    }
    swirl.restore()
  }
}
