// node tests/ux/canvas-pet-bow.e2e.mjs
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet-bow.fixture.tsx', 'canvas-pet-bow', async (page, { base, output }) => {
  page.setDefaultTimeout(4000)
  page.on('console', message => { if (message.type() === 'warning') console.log(message.text()) })
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc.connection-style.v1', 'ribbon')
    localStorage.setItem('oxlyc.connection-flow-style.v1', 'off')
    // Observe actual rendering on both canvases, including backing-store and CSS transforms.
    const ctx = CanvasRenderingContext2D.prototype
    const gradient = ctx.createLinearGradient, paint = ctx.drawImage
    ctx.createLinearGradient = function (...args) {
      const c = this.canvas
      if (c.hasAttribute('data-pet-wire')) {
        c.port = this.getTransform().transformPoint({ x: args[0], y: args[1] })
        c.knot = this.getTransform().transformPoint({ x: args[2], y: args[3] })
      }
      if (c.hasAttribute('data-pet-script-effects') && String(args) === '0,-23,0,22') {
        c.knot = this.getTransform().transformPoint({ x: 0, y: 0 })
      }
      return gradient.apply(this, args)
    }
    ctx.drawImage = function (...args) {
      const c = this.canvas
      if (c.classList.contains('pet-walk') && args.length === 9) {
        c.calls = ((c.calls || 0) + 1) % 4
        if (c.calls === 2) c.head = this.getTransform().transformPoint({ x: 229, y: 47 })
      }
      return paint.apply(this, args)
    }
    window.check = async (count, mode, point) => {
      const frames = []
      const wire = document.querySelector('[data-pet-wire]')
      const bow = document.querySelector('[data-pet-script-effects]')
      const actor = document.querySelector('[data-canvas-pet]')
      const camera = document.querySelector('.generation-canvas-v2__canvas')
      const screen = (c, key, left = false) => {
        const b = c.getBoundingClientRect(), p = c[key]
        return { x: (left ? b.right : b.left) + (left ? -1 : 1) * p.x * b.width / c.width,
          y: b.top + p.y * b.height / c.height }
      }
      const distance = (a, b) => Math.hypot(b.x - a.x, b.y - a.y)
      const choice = actor.querySelector('.pet-offer-art, .pet-knocking')
      // Check the rotated CSS art against a point on the actual current cell.
      // This uses the browser's own layout instead of the SVG transform API.
      const probe = document.createElement('span')
      probe.style.cssText = 'position:absolute;width:0;height:0'
      if (choice && mode !== 'lift') choice.appendChild(probe)
      for (let i = 0; i < count; i++) {
        if (mode === 'lift') {
          window.move(92 * Math.sin(i / 4))
          actor.style.transform = 'translate(' + (350 + 13 * i) + 'px,' + (190 + 6 * i) + 'px)'
        }
        await new Promise(requestAnimationFrame)
        if (mode === 'camera') camera.style.transform =
          'translate(' + (100 - i * 140) + 'px, 10px) scale(' + (.2 + i * .23) + ')'
        await Promise.resolve()
        if (wire.hidden || bow.hidden) throw new Error('The live link disappeared during ' + mode)
        const knot = screen(bow, 'knot')
        const walk = document.querySelector('.pet-walk')
        let head
        if (point) {
          const b = actor.getBoundingClientRect()
          head = { x: b.left + b.width * (actor.hasAttribute('data-left') ? 308 - point[0] : point[0]) / 308,
            y: b.top + b.height * point[1] / 308 }
        }
        if (walk?.head) head = screen(walk, 'head', actor.hasAttribute('data-left'))
        if (mode === 'lift') {
          // The bounding box is centred on the rotated picture centre, even
          // with a cheek pivot. Apply only the rotation to the relative point.
          const rig = actor.querySelector('canvas[data-pet-rig="ready"]')
          const [x, y] = { squish: [202, 60], pinch: [205, 52], surprise: [206, 54], pucker: [211, 47] }[rig.dataset.petDrawing]
          const b = rig.getBoundingClientRect(), m = new DOMMatrix(getComputedStyle(rig).transform)
          const k = actor.getBoundingClientRect().width / 308
          head = { x: b.left + b.width / 2 - k * (m.a * (x - 154) + m.c * (y - 154)),
            y: b.top + b.height / 2 + k * (m.b * (x - 154) + m.d * (y - 154)) }
        }
        if (probe.isConnected && !point) {
          const style = getComputedStyle(choice)
          const x = parseFloat(style.backgroundPositionX), y = parseFloat(style.backgroundPositionY)
          const [u, v] = y > 50 ? (x === 0 ? [202, 47] : x === 50 ? [182, 75] : [198, 61])
            : (x === 0 ? [198, 55] : x === 50 ? [206, 55] : [198, 59])
          probe.style.left = u / 3.08 + '%'
          probe.style.top = v / 3.08 + '%'
          head = probe.getBoundingClientRect()
        }
        frames.push([distance(knot, screen(wire, 'knot')), head && distance(knot, head), knot.x, knot.y])
      }
      probe.remove()
      return frames
    }
  })
  await page.goto(base)
  await page.locator('[data-pet-wire="ribbon"]:visible').waitFor()
  const draw = async scene => {
    await page.evaluate(s => window.draw(s), scene)
    await page.waitForFunction(s => {
      const actor = document.querySelector('[data-canvas-pet]')
      const sprite = actor.querySelector('.canvas-pet-sprite')
      return actor.offsetWidth === Math.round((s.scale || 3) * 98) &&
        (s.choice === 'knock' || sprite?.dataset.pose === (s.pose || 'idle')) &&
        (!s.work || actor.querySelector('[data-pet-bow-guide]').dataset.action === s.work.action)
    }, scene)
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
  }
  const check = async (count, mode, point) => {
    const frames = await page.evaluate(args => window.check(...args), [count, mode, point])
    const worst = col => Math.max(...frames.map(f => f[col] || 0))
    const span = col => worst(col) - Math.min(...frames.map(f => f[col]))
    console.log(mode, 'gap', worst(0).toFixed(2), 'head', frames[0][1] == null ? '-' : worst(1).toFixed(2),
      'travel', span(2).toFixed(2), span(3).toFixed(2))
    assert.ok(worst(0) < 1, 'Both painted canvases should meet at the knot')
    assert.ok(worst(1) < 2, 'The bow should stay on the painted hairpin')
    return frames
  }
  for (const scale of [1, 1.7, 3]) {
    await draw({ scale, left: scale !== 1 })
    await check(4, 'scale ' + scale, [188, 61])
  }
  await check(16, 'camera', [188, 61])
  await draw({ left: true, virtual: true })
  await page.locator('.generation-canvas-v2-node').waitFor({ state: 'detached' })
  await check(4, 'virtual', [188, 61])
  assert.ok(await page.evaluate(() => {
    const c = document.querySelector('[data-pet-wire]')
    const pixels = c.getContext('2d').getImageData(0, 0, 2, c.height).data
    return c.port.x < 0 && pixels.some((a, index) => index % 4 === 3 && a > 100)
  }), 'Clip the strand at the edge without drawing an artificial port')
  await page.screenshot({ path: path.join(output, 'off-stage.png') })
  await draw({ left: true })
  await page.evaluate(() => { document.querySelector('.generation-canvas-v2__canvas').style.transform = '' })
  await draw({ work: { outfit: 'mint', action: 'ponder' } })
  await check(5, 'work', [203, 62])
  for (const choice of ['knock', 'right', 'pair', 'three', 'left']) {
    await draw({ choice })
    await check(15, choice)
  }
  await draw({ choice: 'right', held: true, pose: 'squish' })
  await page.locator('canvas[data-pet-rig="ready"]').waitFor()
  const held = await check(24, 'lift')
  assert.ok(Math.abs(held.at(-1)[2] - held[0][2]) > 200)
  assert.equal(await page.locator('.pet-offer-art').isVisible(), false)
  await page.screenshot({ path: path.join(output, 'lift.png') })
  await draw({ choice: 'pair', pose: 'plop' })
  await check(4, 'returned choice')
  for (const left of [true, false]) {
    await draw({ pose: 'walk', left, quiet: !left })
    await page.evaluate(l => window.travel(l, l), left)
    await page.locator('.pet-walk[data-pet-rig="ready"]').waitFor()
    const frames = await check(25, left ? 'run' : 'walk')
    assert.ok(frames.some(f => f[1] != null) && Math.abs(frames.at(-1)[2] - frames[0][2]) > 30)
  }
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await draw({ choice: 'right' })
  await check(4, 'reduced', [110, 61])
}, { deviceScaleFactor: 1.25 })
