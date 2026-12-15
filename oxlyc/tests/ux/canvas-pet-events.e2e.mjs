// node tests/ux/canvas-pet-events.e2e.mjs — real canvas, local mock jobs.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import ffmpeg from '@ffmpeg-installer/ffmpeg'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-pet-events', async (page, { base, output }) => {
  page.setDefaultTimeout(8500)
  await page.setViewportSize({ width: 1210, height: 770 })
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc.canvas-pet.v1', 'true')
    localStorage.setItem('oxlyc:canvas:composer-pinned', 'false')
  })
  await page.route('**/image/*.png', route => route.fulfill({
    path: path.resolve('resources/onboarding-demo', route.request().url().endsWith('/0.png') ? 'shot-2.jpg' : 'shot-3.jpg'),
    contentType: 'image/jpeg',
  }))
  const ready = async (reducedMotion = 'no-preference') => {
    await page.emulateMedia({ reducedMotion })
    await page.goto(base)
    await page.locator('[data-viewport-ready="true"]').waitFor()
    await page.locator('[data-canvas-pet]').waitFor()
    await page.waitForFunction(() => window.petTest.snapshot().nodes.every(n => n.meta.imageWidth && n.meta.imageHeight))
    await page.mouse.move(80, 130)
  }
  const start = () => page.evaluate(() => window.petTest.start('shot-1'))
  const finish = () => page.evaluate(() => window.petTest.finishNode('shot-1'))
  const peeking = page.locator('[data-pet-visiting="shot-1"] .pet-aside')
  const noSideEffects = async () => assert.deepEqual(await page.evaluate(() => {
    const { requests, generated, cancelled } = window.petTest
    return [requests.length, generated, cancelled]
  }), [0, 0, 0])

  // Wait longer than the preview settling window while the pan is held.
  await ready()
  await start()
  await page.mouse.down({ button: 'middle' })
  await page.mouse.move(104, 152, { steps: 5 })
  await page.locator('.generation-canvas-v2__stage[data-panning]').waitFor()
  await finish()
  await page.waitForTimeout(620)
  assert.equal(await peeking.count(), 0)
  await page.mouse.up({ button: 'middle' })
  await peeking.waitFor()
  await noSideEffects()

  // A mounted off-screen card cannot consume a whole batch's reaction.
  await ready()
  await page.mouse.move(900, 135)
  await page.mouse.down({ button: 'middle' })
  await page.mouse.move(385, 135, { steps: 10 })
  await page.mouse.up({ button: 'middle' })
  await page.waitForFunction(() => {
    const first = document.querySelector('.generation-canvas-v2-node[data-node-id="shot-0"]')
    const next = document.querySelector('.generation-canvas-v2-node[data-node-id="shot-1"]')
    return (!first || first.getBoundingClientRect().right < 0) && next?.getBoundingClientRect().left > 0
  })
  await page.evaluate(() => {
    for (const id of ['shot-0', 'shot-1']) {
      window.petTest.start(id)
      window.petTest.finishNode(id)
    }
  })
  await peeking.waitFor()
  await noSideEffects()

  // A retry during the settling window invalidates the old event. Its own
  // result still deserves a visit inside the old event's five-second cooldown.
  await ready()
  await start()
  await finish()
  await page.locator('[data-node-id="shot-1"][data-status="success"]').waitFor()
  await page.waitForTimeout(100)
  await start()
  await page.waitForTimeout(2250)
  assert.equal(await page.locator('[data-pet-visiting]').count(), 0, 'No stale visit to a retry in progress')
  await finish()
  await peeking.waitFor()
  await noSideEffects()

  // Use a real playing event. A muted hover preview is not a screening.
  const clip = path.join(output, 'screening.webm')
  execFileSync(ffmpeg.path, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=10',
    '-t', '8', '-c:v', 'libvpx', '-threads', '1', '-y', clip], { windowsHide: true })
  await page.route('**/video/clip.webm', route => route.fulfill({ path: clip, contentType: 'video/webm' }))
  await page.clock.install()
  await ready('reduce')
  await page.evaluate(() => window.petTest.start('shot-1', 'video'))
  await finish()
  await page.locator('[data-pet-story="wrapped"]').waitFor()
  await page.clock.fastForward(8500)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const player = page.locator('[data-node-video-player]')
  await player.hover()
  await page.waitForFunction(() => {
    const video = document.querySelector('[data-node-video-player] video')
    return video?.muted && !video.paused
  })
  assert.equal(await page.locator('[data-pet-running], [data-pet-visiting]').count(), 0)
  // A click swaps the SVG under the pointer in Chromium. Its synthetic
  // re-entry must not restart the 120ms hover timer and undo manual controls.
  const playback = () => player.locator('video').evaluate(video => [video.paused, video.muted])
  await player.getByRole('button', { name: '取消静音', exact: true }).click()
  await page.waitForTimeout(260)
  assert.deepEqual(await playback(), [false, false], 'Manual unmute survives an icon change')
  await page.mouse.move(80, 130)
  await player.getByRole('button', { name: '播放', exact: true }).first().click()
  await page.waitForTimeout(260)
  assert.deepEqual(await playback(), [false, false], 'Central play stays audible past the hover timer')
  await peeking.waitFor()
  assert.match(await peeking.textContent(), /开场/)
  await player.getByRole('button', { name: '暂停', exact: true }).click()
  await page.waitForTimeout(260)
  assert.deepEqual(await playback(), [true, false], 'Pausing cannot restart the preview under the pointer')
  await noSideEffects()
  console.log('PASS result during pan, visible batch target, replacement run, hover and explicit screening')
})
