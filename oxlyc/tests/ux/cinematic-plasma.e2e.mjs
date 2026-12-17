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
  const edition = 'oxlyc.connection-edition.v1'
  const interaction = 'oxlyc.connection-film-interaction.v1'
  await pref(interaction, 'false')
  await pref('oxlyc:canvas:composer-pinned', 'false')
  await pref('oxlyc.connection-style.v1', 'kitten')
  await pref('oxlyc.connection-flow-style.v1', 'off')
  await pref(edition, 'film')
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
  const pose = id => page.locator(`[data-plasma-pose="${id}"]`)
  const cat = id => page.locator(`[data-plasma-cat="${id}"]`)
  const actor = page.locator('[data-canvas-pet]')
  const pixels = () => film.evaluate(el => el.toDataURL())
  const settle = () => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
  const checkSeat = () => cat('rest').evaluate(el => {
    const id = el.dataset.plasmaPerch
    const card = document.querySelector(`.generation-canvas-v2-node[data-node-id="${id}"]`)?.getBoundingClientRect()
    const kitten = el.getBoundingClientRect()
    const x = kitten.left + kitten.width / 2
    const belly = kitten.top + kitten.height * .73
    if (!card || x < card.left || x > card.right || Math.abs(belly - card.top) > 2) throw Error('Kitten missed the top of node ' + id)
    return id
  })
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
    assert.ok(await pixels() !== idle, 'The main filament moves without Ranran or cartoon light trails')
    await pref(interaction, 'false')
    await pref('oxlyc.canvas-pet.v1', 'true')
    await actor.waitFor()
    if (page.video()) console.log('Interactive clip starts at', await page.evaluate(() => performance.now()))
    await pref(interaction, 'true')
    await cat('rest').waitFor()
    const home = await checkSeat()
    await page.waitForTimeout(460)
    await checkSeat()
    await shot('resting')
    const before = await graph()
    await page.locator('canvas[data-plasma-strike="node"][data-plasma-target="shot-2"]').waitFor()
    const startled = page.waitForFunction(() => document.querySelector('[data-plasma-cat="startled"]'), null, { polling: 25 })
    await page.waitForTimeout(80)
    await shot('induction')
    await startled
    await shot('charge')
    await cat('jump').waitFor()
    await page.waitForTimeout(200)
    await shot('jump')
    await page.waitForFunction(() => document.querySelector('[data-plasma-pose="catch"]'), null, { polling: 25 })
    await pose('stroke').locator('[data-film-kitten="cuddle"]').waitFor()
    await page.waitForTimeout(540)
    await shot('cuddle')
    assert.equal(await page.locator('[data-plasma-cat]:visible').count(), 0)
    await cat('return').waitFor()
    await cat('rest').waitFor()
    await page.waitForTimeout(50)
    assert.equal(await checkSeat(), home, 'A returning kitten should land on her node')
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
    await pose('spark').waitFor()
    await page.waitForTimeout(65)
    await shot('spark')
    await page.mouse.move(24, 118)
    await pose('spark').waitFor({ state: 'detached' })
    if (page.video()) console.log('Interactive clip ends at', await page.evaluate(() => performance.now()))
    assert.deepEqual(await graph(), before, 'A discharge cannot create edges, change selection or edit the graph')
    assert.equal(await page.locator('canvas.generation-canvas-v2__edge-flow').count(), 0)
    await pref(interaction, 'false')
    await page.locator('[data-plasma-cat]').waitFor({ state: 'detached' })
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
    assert.equal(await page.locator('[data-plasma-cat], [data-plasma-strike], [data-plasma-pose]').count(), 0)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await cat('rest').waitFor()
    const stage = page.locator('.generation-canvas-v2__stage')
    const camera = stage.locator('.generation-canvas-v2__canvas')
    for (const ctrlKey of [true, false]) {
      const previous = await camera.evaluate(el => el.style.transform)
      await stage.dispatchEvent('wheel', { ctrlKey, clientX: 800, clientY: 350, deltaY: ctrlKey ? -36 : 48 })
      await page.waitForFunction(old => document.querySelector('.generation-canvas-v2__canvas').style.transform !== old, previous)
      await page.waitForFunction(() => !document.querySelector('[data-viewport-moving=true]'))
      await settle()
      await checkSeat()
    }
    await page.getByRole('button', { name: '隐藏连线', exact: true }).click()
    await film.waitFor({ state: 'detached' })
    assert.equal(await page.locator('[data-plasma-cat], [data-plasma-strike], [data-plasma-pose]').count(), 0)
    await page.getByRole('button', { name: '显示连线', exact: true }).click()
    await cat('rest').waitFor()
    await pref(edition, 'cartoon')
    await page.locator('canvas.generation-canvas-v2__edge-raster[data-connection-style="kitten"]').waitFor()
    assert.equal(await page.locator('[data-plasma-cat], [data-plasma-strike], [data-plasma-pose]').count(), 0)
    assert.deepEqual(await graph(), before)
    assert.deepEqual(await page.evaluate(() => [window.petTest.requests.length, window.petTest.generated]), [0, 0])
    assert.deepEqual(errors, [])
    console.log('PASS idle filament, node perch, induction, leap, cuddle, landing, spark, static mode, reduced motion, zoom, pan, hide and cartoon restore')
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
