import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

const runFixture = process.env.DOPI_ILLUSTRATED_ELECTRON === '1'
  ? (await import('./helpers/foliageDesktopFixture.mjs')).withFoliageDesktopFixture : withProductionFixture

await runFixture('tests/ux/canvas-foliage.fixture.tsx', 'canvas-illustrated', async (page, { base, output }) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc:canvas:composer-pinned', 'false')
    const key = 'oxlyc.canvas-appearance.v1'
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ style: 'grid', color: 'mistBlue', starfield: false }))
  })
  await page.route('**/image/*.png', route => route.fulfill({
    path: path.resolve('resources/onboarding-demo', route.request().url().endsWith('/0.png') ? 'shot-2.jpg' : 'shot-3.jpg'),
    contentType: 'image/jpeg',
  }))
  const scene = page.locator('[data-illustrated-scene]')
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('oxlyc.canvas-appearance.v1')))
  const state = () => page.evaluate(() => {
    const s = interactionTest.canvas.getState()
    return { positions: s.nodes.map(n => n.position), zoom: s.canvasZoom, offset: s.canvasOffset }
  })
  const choose = async name => {
    await page.locator('[data-canvas-appearance-trigger]').click()
    await page.locator('[data-appearance-tab=motion]').click()
    const radio = page.getByRole('radio', { name, exact: true })
    await radio.click()
    if (name === '雨夜霓虹港') {
      const menu = page.getByRole('dialog', { name: '画布设置', exact: true })
      assert.ok(await menu.evaluate(el => el.scrollWidth <= el.clientWidth), 'Settings fit the panel')
      await menu.screenshot({ path: path.join(output, 'settings.png') })
    }
    assert.equal(await radio.getAttribute('aria-checked'), 'true')
    await page.getByRole('button', { name: '关闭画布设置', exact: true }).click()
  }
  const ready = async style => {
    await page.locator(`[data-illustrated-scene="${style}"][data-scene-status="ready"] canvas`).waitFor()
    assert.equal(await scene.locator('canvas').count(), 1)
    assert.equal(await scene.evaluate(el => getComputedStyle(el).pointerEvents), 'none')
    assert.deepEqual(await saved(), { style: 'grid', color: 'mistBlue', starfield: true, starfieldStyle: style })
  }

  await page.goto(base + '?zoom=0.8')
  await page.bringToFront()
  const node = page.locator('[data-node-id="node-0"]')
  await node.waitFor()
  await page.evaluate(() => {
    const s = interactionTest.canvas.getState()
    const nodes = s.nodes.map((node, i) => ({
      ...node, title: i ? '结伴回家' : '巷口相遇',
      position: { x: i ? 276 : -28, y: i ? 600 : 530 }, size: { width: 240, height: 240 },
      meta: { imageAspectRatio: 1, previewHeight: 240, userResized: true },
    }))
    const edges = [{ id: 'story-link', source: 'node-0', target: 'node-1', mode: 'reference', order: 0 }]
    s.restoreSnapshot({ nodes, edges, groups: [], selectedNodeIds: [] })
    s.clearSelection()
  })
  const before = await state()
  for (const [style, name] of [['neonHarbor', '雨夜霓虹港'], ['vesper', '暮光天使'], ['daybreak', '风过眼睫']]) {
    await choose(name)
    await ready(style)
    await page.mouse.move(1180, 520)
    const clip = style === 'vesper' ? { x: 250, y: 130, width: 550, height: 250 } : { x: 820, y: 180, width: 520, height: 530 }
    const initial = await page.screenshot({ clip })
    await page.waitForTimeout(400)
    assert.ok(!initial.equals(await page.screenshot({ clip })), `${name} should animate away from the nodes`)
    assert.deepEqual(await state(), before, 'Background motion leaves the graph and viewport unchanged')
    await page.mouse.move(1190, 525)
    await page.waitForTimeout(300)
    await page.screenshot({ path: path.join(output, style + '.png') })
  }

  const box = await node.boundingBox()
  await page.mouse.move(box.x + 70, box.y + 60)
  await page.mouse.down()
  await page.mouse.move(box.x + 150, box.y + 20, { steps: 8 })
  await page.mouse.up()
  await page.waitForFunction(() => interactionTest.canvas.getState().nodes[0].position.x !== -28)
  const moved = (await state()).positions[0]
  assert.ok(Math.abs(moved.x - before.positions[0].x - 80 / before.zoom) < 2)
  assert.ok(Math.abs(moved.y - before.positions[0].y + 40 / before.zoom) < 2)
  await page.mouse.move(1180, 520)
  await page.keyboard.down('Control')
  await page.mouse.wheel(0, -240)
  await page.keyboard.up('Control')
  await page.waitForFunction(zoom => interactionTest.canvas.getState().canvasZoom !== zoom, before.zoom)
  assert.equal(await page.evaluate(() => interactionTest.audit.generationRequests), 0)

  await page.reload()
  await ready('daybreak')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.locator('[data-scene-status="static"] img').waitFor()
  assert.equal(await scene.locator('canvas').count(), 0)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await ready('daybreak')
  await page.evaluate(() => foliageTest.performance.setState({ enabled: true }))
  await scene.waitFor({ state: 'detached' })
  await page.evaluate(() => foliageTest.performance.setState({ enabled: false }))
  await ready('daybreak')
  await scene.locator('canvas').evaluate(el => el.dispatchEvent(new Event('webglcontextlost', { cancelable: true })))
  const poster = page.locator('[data-illustrated-scene][data-scene-status="fallback"] img')
  await poster.waitFor()
  await poster.evaluate(el => el.decode())
  assert.equal(await scene.locator('canvas').count(), 0)
  await choose('关闭')
  await scene.waitFor({ state: 'detached' })
  assert.equal((await saved()).starfield, false)
  await choose('风过眼睫')
  await ready('daybreak')

  // Reload with motion disabled. Only the poster should be needed until motion resumes.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await choose('暮光天使')
  const model = '**/canvas-scenes/vesper.glb'
  let modelRequests = 0
  await page.route(model, route => { modelRequests++; return route.abort('failed') })
  await page.reload()
  const still = page.locator('[data-illustrated-scene="vesper"][data-scene-status="static"] img')
  await still.waitFor()
  await still.evaluate(el => el.decode())
  assert.equal(await still.getAttribute('src'), './canvas-scenes/vesper.webp')
  assert.equal(await scene.locator('canvas').count(), 0)
  assert.equal(modelRequests, 0)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await poster.waitFor()
  assert.ok(modelRequests > 0, 'A failed angel model request should restore the poster')
  await poster.evaluate(el => el.decode())
  assert.equal(await scene.locator('canvas').count(), 0)
  assert.equal((await saved()).starfieldStyle, 'vesper')
  await page.unroute(model)
  await choose('关闭')
  await choose('暮光天使')
  await ready('vesper')
  assert.equal(await page.evaluate(() => interactionTest.audit.generationRequests), 0)

  // Mount above each source image's next power of two. Resizing an already
  // uploaded texture cannot reproduce the failure; rain alone also passes a
  // screenshot-difference test, even if every building has turned black.
  for (const [style, width] of [['neonHarbor', 2234], ['daybreak', 4224]]) {
    await page.setViewportSize({ width, height: 200 })
    await page.evaluate(style => {
      const key = 'oxlyc.canvas-appearance.v1'
      localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key)), starfieldStyle: style }))
    }, style)
    await page.reload()
    await ready(style)
    // A reload restores the fixture's selection. At 200px tall its floating
    // toolbar and prompt cover most of the central background sample.
    await page.evaluate(() => interactionTest.canvas.getState().clearSelection())
    assert.ok(await scene.locator('img').evaluate(img => img.width > img.naturalWidth))
    const clip = { x: width / 2 - 160, y: 83, width: 320, height: 96 }
    const pixels = await page.screenshot({ clip })
    const lit = await page.evaluate(async data => {
      const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(data), c => c.charCodeAt(0))]))
      const ctx = new OffscreenCanvas(32, 10).getContext('2d')
      ctx.drawImage(bitmap, 0, 0, 32, 10)
      bitmap.close()
      const rgba = ctx.getImageData(0, 0, 32, 10).data
      let count = 0
      for (let i = 0; i < rgba.length; i += 4) {
        if (Math.max(rgba[i], rgba[i + 1], rgba[i + 2]) > 48) count++
      }
      return count / 320
    }, pixels.toString('base64'))
    assert.ok(lit > 0.35, `${style} at ${width}px lost the backdrop, lit fraction ${lit}`)
    await page.screenshot({ path: path.join(output, style + '-wide.png') })
  }
  console.log('PASS illustrated backgrounds: motion, selection, node drag, zoom, reload, performance mode, fallback, retry and wide-screen textures')
})
