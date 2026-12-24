// node tests/ux/canvas-completion.e2e.mjs
/* global window, document */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import ffmpeg from '@ffmpeg-installer/ffmpeg'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-completion', async (page, { base, output }) => {
  page.setDefaultTimeout(10000)
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc.canvas-pet.v1', 'false')
    localStorage.setItem('oxlyc:canvas:composer-pinned', 'false')
  })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const video = path.join(output, 'clip.webm')
  const audio = path.join(output, 'clip.wav')
  execFileSync(ffmpeg.path, [
    '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=5',
    '-t', '4', '-c:v', 'libvpx', '-threads', '1', video, '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', audio,
  ], { windowsHide: true })
  await page.route('**/video/clip.webm', route => route.fulfill({ path: video, contentType: 'video/webm' }))
  await page.route('**/audio/clip.wav', route => route.fulfill({ path: audio, contentType: 'audio/wav' }))
  await page.route('**/image/*.png', route => route.fulfill({
    path: path.resolve('resources/onboarding-demo/shot-2.jpg'), contentType: 'image/jpeg',
  }))

  const node = page.locator('.generation-canvas-v2-node[data-node-id="shot-1"]')
  const mark = page.locator('[data-generation-complete="shot-1"]')
  const locate = page.locator('[data-completion-locate]')
  const start = kind => page.evaluate(kind => window.petTest.start('shot-1', kind), kind)
  const finish = () => page.evaluate(() => window.petTest.finishNode('shot-1'))
  const camera = () => page.evaluate(() => {
    const { canvasOffset, canvasZoom, selectedNodeIds } = window.petTest.snapshot()
    return { canvasOffset, canvasZoom, selectedNodeIds }
  })
  const checkBounds = async () => {
    const [card, ring] = await Promise.all([node.boundingBox(), mark.boundingBox()])
    for (const key of ['x', 'y', 'width', 'height']) {
      assert.ok(Math.abs(card[key] - ring[key]) < 2, 'Completion marker follows preview ' + key)
    }
  }

  await page.goto(base)
  await page.locator('[data-viewport-ready=true]').waitFor()
  await page.waitForFunction(() => window.petTest.snapshot().nodes.every(n => n.meta.imageWidth && n.meta.imageHeight))
  assert.equal(await page.locator('[data-canvas-pet], [data-generation-complete], [data-completion-locate]').count(), 0)
  const initial = await camera()
  await start('image')
  await finish()
  await page.locator('[data-generation-complete="shot-1"][data-media=image][data-burst=true]').waitFor()
  assert.deepEqual(await camera(), initial)
  await checkBounds()
  await page.mouse.move(470, 350)
  await page.keyboard.down('Control')
  for (let i = 0; i < 8; i++) await page.mouse.wheel(0, 120)
  await page.keyboard.up('Control')
  await page.waitForFunction(() => window.petTest.snapshot().canvasZoom <= .3 &&
    !document.querySelector('[data-viewport-moving=true]'))
  await checkBounds()
  await page.locator('[data-generation-complete="shot-1"][data-burst=true]').waitFor({ state: 'detached' })
  await checkBounds()
  const star = await mark.locator('.completion-star').boundingBox()
  assert.ok(star.width >= 18, 'The settled star must remain legible at overview zoom')
  await node.click()
  await mark.waitFor({ state: 'detached' })
  await page.waitForFunction(() => window.petTest.snapshot().selectedNodeIds.includes('shot-1'))

  // A retry cancels the previous celebration, even when its old result is retained.
  await start('video')
  await finish()
  await page.locator('[data-generation-complete="shot-1"][data-media=video][data-burst=true]').waitFor()
  await start('video')
  await mark.waitFor({ state: 'detached' })
  await start('audio')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.mouse.move(370, 250)
  await page.mouse.wheel(0, 1800)
  await page.waitForFunction(() => window.petTest.snapshot().canvasOffset.y < -800)
  const away = await camera()
  await finish()
  await locate.waitFor()
  assert.equal(await mark.isVisible(), false)
  assert.deepEqual(await camera(), away, 'An offscreen completion must not steal the view or selection')
  await locate.click()
  await locate.waitFor({ state: 'hidden' })
  await page.locator('[data-generation-complete="shot-1"][data-media=audio]').waitFor()
  await checkBounds()
  assert.notEqual(await mark.getAttribute('data-burst'), 'true')
  assert.equal(await mark.evaluate(el => el.getAnimations({ subtree: true }).length), 0)
  const centered = await camera()
  assert.equal(centered.canvasZoom, away.canvasZoom)
  assert.deepEqual(centered.selectedNodeIds, away.selectedNodeIds)
  const box = await node.boundingBox()
  const stage = await page.locator('.generation-canvas-v2__stage').boundingBox()
  for (const [axis, size] of [['x', 'width'], ['y', 'height']]) {
    assert.ok(Math.abs(box[axis] + box[size] / 2 - stage[axis] - stage[size] / 2) < 2)
  }

  const saved = await page.evaluate(() => window.petTest.snapshot())
  await page.evaluate(state => window.petTest.restoreArt(state, 'second-canvas'), saved)
  await mark.waitFor({ state: 'detached' })
  await node.waitFor()
  assert.equal(await locate.isVisible(), false)

  // A burst in a different category can be located deliberately. Even after
  // switching categories the button must not bounce between visited results.
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.evaluate(() => {
    const test = window.petTest
    const snap = test.snapshot()
    const [first] = snap.nodes
    const nodes = [first, ...Array.from({ length: 5 }, (_, i) => ({
      ...first, id: 'cast-' + i, categoryId: 'cast', position: { x: 12000 * i, y: 150 },
    }))]
    test.restoreArt({ ...snap, nodes, edges: [] }, 'second-canvas')
    for (const card of nodes.slice(1)) {
      test.start(card.id, 'image')
      test.finishNode(card.id)
    }
  })
  await locate.waitFor()
  assert.equal(await locate.locator('small').textContent(), '5')
  assert.equal(await page.locator('[data-generation-complete][data-burst=true]').count(), 3)
  assert.equal(await page.locator('[data-generation-complete]:visible').count(), 0)
  await locate.click()
  await page.locator('[data-generation-complete="cast-4"]').waitFor()
  // The first visit auto-fits the entire new category. Zoom back in so
  // each subsequent jump has exactly one result in the viewport.
  await page.waitForFunction(() => {
    const selected = document.querySelector('[data-generation-complete="cast-4"]')?.getBoundingClientRect()
    const stage = document.querySelector('.generation-canvas-v2__stage').getBoundingClientRect()
    return selected && Math.abs(selected.x + selected.width / 2 - stage.x - stage.width / 2) < 2 &&
      !document.querySelector('[data-viewport-moving=true]')
  })
  await page.locator('.generation-canvas-v2 input[type="range"][aria-valuetext]').fill('65')
  await page.waitForFunction(() => window.petTest.snapshot().canvasZoom === .65)
  for (let index = 3; index >= 0; index--) {
    await page.locator('[data-completion-locate="cast-' + index + '"]').click()
    await page.locator('[data-generation-complete="cast-' + index + '"]').waitFor()
  }
  await locate.waitFor({ state: 'hidden' })
  console.log('PASS media celebrations without pets, zoom, click-through, retry, reduced motion, offscreen navigation, restore and batches')
})
