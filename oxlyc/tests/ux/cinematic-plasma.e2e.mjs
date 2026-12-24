// Real editor, real stroke renderer and pet. Never contacts a model or opens a user project.
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'film-plasma', async (first, { base, output }) => {
  const viewport = { width: 1240, height: 760 }
  const context = await first.context().browser().newContext({
    viewport, reducedMotion: 'no-preference',
    ...(process.env.DOPI_FILM_CAPTURE && { recordVideo: { dir: output, size: viewport } }),
  })
  const preferences = await context.newPage()
  await preferences.route('**/preferences', r => r.fulfill({ contentType: 'text/html', body: '<title>Preferences</title>' }))
  await preferences.goto(base + '/preferences')
  const pref = (key, value) => preferences.evaluate(([k, v]) => localStorage.setItem(k, v), [key, value])
  const art = 'oxlyc.connection-style.v1'
  const interaction = 'oxlyc.connection-film-interaction.v1'
  await pref(interaction, 'false')
  await pref('oxlyc:canvas:composer-pinned', 'false')
  await pref(art, 'plasmaFilm')
  await pref('oxlyc.connection-flow-style.v1', 'off')
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.setDefaultTimeout(11500)
  await page.route(/\/(?:image|thumbnail)\/\d\.png$/, r => r.fulfill({
    path: path.resolve('resources/onboarding-demo', 'shot-' + (Number(path.basename(r.request().url(), '.png')) + 2) + '.jpg'),
    contentType: 'image/jpeg',
  }))
  const shot = name => page.screenshot({ path: path.join(output, name + '.png') })
  const film = page.locator('canvas.generation-canvas-v2__edge-raster[data-connection-style="plasmaFilm"]')
  // A branch is visible for only 530 ms. Sample at the next paint instead
  // of allowing a locator's polling interval to outlast the entire flash.
  const induction = () => page.waitForFunction(() =>
    document.querySelector('canvas[data-plasma-strike="node"][data-plasma-target="shot-2"]:not([hidden])'))
  const pose = id => page.locator(`[data-plasma-pose="${id}"]`)
  const actor = page.locator('[data-canvas-pet]')
  const kitten = page.locator('[data-kitten]')
  const pixels = () => film.evaluate(el => el.toDataURL())
  const settle = () => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
  const graph = () => page.evaluate(() => {
    const { nodes, edges, canUndo, canRedo, selectedNodeIds } = window.petTest.snapshot()
    return [nodes.map(n => [n.id, n.position, n.size, n.prompt]), edges, canUndo, canRedo, selectedNodeIds]
  })
  try {
    await page.goto(base + '?handoff')
    await page.locator('[data-viewport-ready=true]').waitFor()
    await page.evaluate(() => {
      const { nodes, edges } = window.petTest.snapshot()
      const layout = [[-8, 94, 234], [866, 245, 210], [395, 364, 156]]
      const cards = layout.map(([x, y, size], i) => ({
        ...nodes[0], id: 'shot-' + i, title: ['巷口相遇', '结伴回家', '小小修理师'][i],
        position: { x, y }, size: { width: size, height: size },
        meta: { imageAspectRatio: 1, previewHeight: size, userResized: true },
        result: { ...nodes[0].result, id: 'image-' + i, url: '/image/' + i + '.png', thumbnailUrl: '/thumbnail/' + i + '.png' },
      }))
      window.petTest.restoreArt({ nodes: cards, edges, selectedNodeIds: [], groups: [] })
    })
    await film.waitFor()
    await Promise.all([0, 1, 2].map(i =>
      page.locator(`[data-node-id="shot-${i}"] img[src$="/thumbnail/${i}.png"]`).first().evaluate(img => img.decode())))
    await pref(interaction, 'true')
    await page.waitForTimeout(210)
    const idle = await pixels()
    await page.waitForTimeout(310)
    assert.ok(await pixels() !== idle, 'The main filament moves without Ranran or light trails')
    await induction()
    assert.equal(await page.locator('[data-canvas-pet], [data-kitten]').count(), 0, 'Lightning works without enabling any pets')
    await pref(interaction, 'false')
    await pref('oxlyc.canvas-pet.v1', 'true')
    await actor.waitFor()
    if (page.video()) console.log('Interactive clip starts at', await page.evaluate(() => performance.now()))
    const before = await graph()
    await pref(interaction, 'true')
    await induction()
    await page.waitForTimeout(80)
    await shot('induction')
    assert.equal(await kitten.count(), 1, 'The film renderer cannot mount a second cat')
    const companion = await kitten.elementHandle()
    // Move her to a nearby open patch to exercise actual range detection,
    // even if her next independent activity takes her away from the wire.
    if (!(await pose('spark').isVisible())) {
      const box = await actor.boundingBox()
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await page.mouse.down()
      await page.mouse.move(817, 571, { steps: 12 })
      await page.mouse.up()
      await page.mouse.move(774, 110)
      await page.locator('[data-canvas-pet][data-static-ready="true"]').waitFor()
      await actor.hover()
    }
    await page.waitForFunction(() => document.querySelector('[data-plasma-pose="spark"]'))
    await page.waitForTimeout(65)
    await shot('spark')
    await page.mouse.move(24, 118)
    await pose('spark').waitFor({ state: 'detached' })
    if (page.video()) console.log('Interactive clip ends at', await page.evaluate(() => performance.now()))
    assert.deepEqual(await graph(), before, 'A discharge cannot create edges, change selection or edit the graph')
    assert.equal(await page.locator('canvas.generation-canvas-v2__edge-flow').count(), 0)
    await pref(interaction, 'false')
    await page.locator('[data-canvas-pet][data-static-ready="true"]').waitFor({ state: 'detached' })
    await film.waitFor()
    await settle()
    const still = await pixels()
    await page.waitForTimeout(440)
    assert.ok((await pixels()) === still, 'A film still cannot advance by itself')
    await shot('still')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await pref(interaction, 'true')
    await settle()
    const reduced = await pixels()
    await page.waitForTimeout(950)
    assert.ok(await pixels() === reduced, 'Reduced motion keeps the main arc still')
    assert.equal(await page.locator('[data-plasma-strike], [data-plasma-pose="spark"]').count(), 0)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.locator('canvas[data-plasma-strike="node"]').waitFor()
    const stage = page.locator('.generation-canvas-v2__stage')
    const camera = stage.locator('.generation-canvas-v2__canvas')
    for (const ctrlKey of [true, false]) {
      const previous = await camera.evaluate(el => el.style.transform)
      await stage.dispatchEvent('wheel', { ctrlKey, clientX: 800, clientY: 350, deltaY: ctrlKey ? -36 : 48 })
      await page.waitForFunction(old => document.querySelector('.generation-canvas-v2__canvas').style.transform !== old, previous)
      await page.waitForFunction(() => !document.querySelector('[data-viewport-moving=true]'))
      await settle()
      assert.ok(await film.isVisible())
    }
    await page.getByRole('button', { name: '隐藏连线', exact: true }).click()
    await film.waitFor({ state: 'detached' })
    assert.equal(await kitten.count(), 1, 'Hiding wires leaves Ranran’s kitten mounted')
    assert.equal(await page.locator('[data-plasma-strike], [data-plasma-pose="spark"]').count(), 0)
    await page.getByRole('button', { name: '显示连线', exact: true }).click()
    await page.locator('canvas[data-plasma-strike="node"]').waitFor()
    await pref(art, 'plasma')
    await page.locator('canvas.generation-canvas-v2__edge-raster[data-connection-style="plasma"]').waitFor()
    assert.equal(await page.locator('[data-plasma-strike], [data-plasma-pose="spark"]').count(), 0)
    await pref(art, 'kitten')
    await page.locator('canvas.generation-canvas-v2__edge-raster[data-connection-style="kitten"]').waitFor()
    assert.ok(await companion.evaluate(el => el.isConnected), 'Changing the stroke style keeps the same companion')
    assert.equal(await page.locator('[data-plasma-strike], [data-plasma-pose="spark"]').count(), 0)
    assert.deepEqual(await graph(), before)
    assert.deepEqual(await page.evaluate(() => [window.petTest.requests.length, window.petTest.generated]), [0, 0])
    await pref(art, 'plasmaFilm')
    await film.waitFor()
    await page.reload()
    await page.locator('[data-viewport-ready=true]').waitFor()
    await film.waitFor()
    await actor.waitFor()
    assert.equal(await page.evaluate(key => localStorage.getItem(key), art), 'plasmaFilm')
    assert.equal(await kitten.count(), 1, 'Reload restores just one companion alongside the cinematic arc')
    assert.deepEqual(errors, [])
    console.log('PASS induction, spark, static mode, reduced motion, zoom, pan, hide, ordinary plasma, kitten, cinematic restore on reload')
  } catch (error) {
    console.log(errors, await page.locator('[data-canvas-pet]').evaluateAll(nodes => nodes.map(n => ({ ...n.dataset }))))
    await shot('failed')
    throw error
  } finally {
    const video = page.video()
    await context.close()
    if (video) await video.saveAs(path.join(output, 'capture.webm'))
  }
})
