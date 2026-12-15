// node tests/ux/canvas-pet-gnaw-results.e2e.mjs
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import ffmpeg from '@ffmpeg-installer/ffmpeg'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-pet-gnaw-results', async (page, { base, output }) => {
  page.setDefaultTimeout(10000)
  await page.setViewportSize({ width: 1210, height: 770 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc.canvas-pet.v1', 'true')
    localStorage.setItem('oxlyc:canvas:composer-pinned', 'false')
  })
  const clip = path.join(output, 'clip.webm')
  execFileSync(ffmpeg.path, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=10',
    '-t', '4', '-c:v', 'libvpx', '-threads', '1', '-y', clip], { windowsHide: true })
  await page.route('**/video/clip.webm', route => route.fulfill({ path: clip, contentType: 'video/webm' }))
  await page.route('**/image/*.png', route => route.fulfill({
    path: path.resolve('resources/onboarding-demo', route.request().url().endsWith('/0.png') ? 'shot-2.jpg' : 'shot-3.jpg'),
    contentType: 'image/jpeg',
  }))

  const actor = page.locator('[data-canvas-pet]')
  const card = page.locator('.generation-canvas-v2-node[data-node-id="shot-1"]')
  const visit = page.locator('[data-pet-visiting="shot-1"]')
  const grip = page.locator('[data-pet-grip="shot-1"]')
  const snapshot = () => page.evaluate(() => window.petTest.snapshot())
  const review = async kind => {
    await page.evaluate(type => window.petTest.start('shot-1', type), kind)
    await page.locator('[data-node-id="shot-1"][data-status="running"]').waitFor()
    await page.evaluate(() => window.petTest.finishNode('shot-1'))
    await page.locator('[data-pet-running]').waitFor()
    await visit.locator('.pet-aside').waitFor()
    const before = await snapshot()
    assert.equal(before.nodes.find(node => node.id === 'shot-1').result.type, kind)
    assert.equal(await grip.count(), 0, 'The review comes before the first bite')
    await visit.locator('.pet-lookout[data-face="yes"]').waitFor()
    return before
  }

  for (const kind of ['image', 'video']) {
    await page.goto(base)
    await page.locator('[data-viewport-ready="true"]').waitFor()
    await actor.waitFor()
    await page.waitForFunction(() => window.petTest.snapshot().nodes.every(n => n.meta.imageWidth && n.meta.imageHeight))
    await page.mouse.move(80, 130)
    assert.equal(await grip.count(), 0, 'Restoring existing results is not a fresh generation')
    const before = await review(kind)
    await grip.locator('[data-gnaw="open"]').waitFor()
    assert.match(await grip.locator('.pet-aside').textContent(), kind === 'image' ? /图/ : /片|帧/)
    await page.screenshot({ path: path.join(output, kind + '.png') })
    // Count distinct bursts without assuming a particular chewing rhythm.
    let previous = null
    for (let bite = 0; bite < 3; bite++) {
      const next = await page.waitForFunction(last => {
        const crumbs = document.querySelector('[data-pet-grip="shot-1"] .pet-crumbs')
        return crumbs && crumbs !== last && crumbs
      }, previous)
      await previous?.dispose()
      previous = next
    }
    await previous.dispose()
    assert.deepEqual(await snapshot(), before, 'Bites must leave media, graph, selection and history unchanged')

    if (kind === 'image') {
      const box = await actor.boundingBox()
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await page.mouse.down()
      await page.mouse.move(1090, 550, { steps: 10 })
      await page.locator('[data-carrying="true"]').waitFor()
      await page.mouse.up()
      await page.mouse.move(80, 130)
      await grip.waitFor({ state: 'detached' })
      assert.deepEqual(await snapshot(), before, 'Lifting the pet leaves the node in place')
      const second = await review(kind)
      await page.locator('[data-canvas-pet][data-pet-pose="idle"]').waitFor()
      assert.equal(await grip.count(), 0, 'A second result can have an ordinary review')
      assert.deepEqual(await snapshot(), second)
    } else {
      await card.click({ position: { x: 25, y: 30 } })
      await page.waitForFunction(() => window.petTest.snapshot().selectedNodeIds.includes('shot-1'))
      await page.keyboard.press('Delete')
      await card.waitFor({ state: 'detached' })
      await grip.waitFor({ state: 'detached' })
      await actor.waitFor()
      assert.equal(await page.locator('[data-gnaw], .pet-crumbs').count(), 0, 'No stranded sprites or crumbs')
    }
    assert.deepEqual(await page.evaluate(() => {
      const { generated, cancelled, requests } = window.petTest
      return [generated, cancelled, requests.length]
    }), [0, 0, 0])
  }
  console.log('PASS fresh image and video reviews, repeated bites, pickup, ordinary review and node deletion')
})
