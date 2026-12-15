// node tests/ux/canvas-pet-visits.e2e.mjs — isolated desktop, real store, canvas and local media.
import { execFileSync } from 'node:child_process'
import ffmpeg from '@ffmpeg-installer/ffmpeg'
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-pet-visits', async (page, { base, output }) => {
  page.setDefaultTimeout(10000)
  await page.setViewportSize({ width: 1210, height: 770 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc.canvas-pet.v1', 'true')
    localStorage.setItem('oxlyc:canvas:composer-pinned', 'false')
  })
  const video = path.join(output, 'clip.webm')
  execFileSync(ffmpeg.path, [
    '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=10', '-t', '4',
    '-c:v', 'libvpx', '-threads', '1', '-y', video,
  ], { windowsHide: true })
  await page.route('**/video/clip.webm', route => route.fulfill({ path: video, contentType: 'video/webm' }))
  for (const [id, frame] of [2, 3, 6].entries()) {
    await page.route('**/image/' + id + '.png', route => route.fulfill({
      path: path.resolve('resources/onboarding-demo', 'shot-' + frame + '.jpg'), contentType: 'image/jpeg',
    }))
  }
  const actor = page.locator('[data-canvas-pet]')
  const shot = page.locator('.generation-canvas-v2-node[data-node-id="shot-1"]')
  const ready = async () => {
    await page.goto(base)
    await page.locator('[data-viewport-ready="true"]').waitFor()
    await actor.waitFor()
    await page.waitForFunction(() => window.petTest.snapshot().nodes.every(n => n.meta.imageWidth && n.meta.imageHeight))
    await page.evaluate(() => document.fonts.ready)
  }

  const snapshot = () => page.evaluate(() => window.petTest.snapshot())
  const capture = name => page.screenshot({ path: path.join(output, name + '.png') })
  const point = async (locator, x = .5, y = .5) => {
    const box = await locator.boundingBox()
    return [box.x + box.width * x, box.y + box.height * y]
  }
  const noRequests = async () => assert.deepEqual(await page.evaluate(() => {
    const { generated, cancelled, requests } = window.petTest
    return [generated, cancelled, requests.length]
  }), [0, 0, 0], 'Watching a result cannot trigger a generation, cancellation or chat turn')
  const peek = async (id, name) => {
    const pet = page.locator(`[data-canvas-pet][data-pet-visiting="${id}"]`)
    const aside = pet.locator('.pet-aside')
    await aside.waitFor()
    await pet.locator('.pet-lookout[data-face]').waitFor()
    await page.waitForFunction(() => {
      const bubble = document.querySelector('[data-pet-visiting] .pet-aside')
      return bubble?.textContent && Number(getComputedStyle(bubble).opacity) > .95
    })
    assert.ok(await pet.evaluate(el => {
      const card = document.querySelector('.generation-canvas-v2-node[data-node-id="' + el.dataset.petVisiting + '"]')
      const n = card.getBoundingClientRect()
      const p = el.getBoundingClientRect()
      const girl = el.querySelector('.pet-lookout__girl')
      // Check artwork independently of the larger, unchanged pointer target.
      // Offset coordinates exclude transient entrance and hiding animations.
      const fraction = girl.closest('[data-face="wink"],[data-face="yes"]') ? .81 : .89
      const grip = el.dataset.petEdge === 'top' ? girl.offsetTop + girl.offsetHeight * .733 - 110
        : girl.offsetLeft + girl.offsetWidth * fraction - 102
      if (Math.abs(grip) > 1 || girl.offsetWidth !== 76) return false
      const x = p.x + p.width / 2, y = p.y + p.height / 2
      let points
      if (el.dataset.petEdge === 'top' && Math.abs(n.top - p.bottom) < 18) {
        points = [-20, 0, 20].map(dx => [x + dx, n.top + 3])
      } else if (el.dataset.petEdge === 'right' && Math.abs(n.right - p.left) < 18) {
        points = [-20, 0, 20].map(dy => [n.right - 3, y + dy])
      } else if (el.dataset.petEdge === 'left' && Math.abs(n.left - p.right) < 18) {
        points = [-20, 0, 20].map(dy => [n.left + 3, y + dy])
      }
      return !!points && points.every(([x, y]) => card.contains(document.elementFromPoint(x, y)))
    }), 'Pet must hug a real edge and let the node receive events at that edge')
    await capture(name)
    await noRequests()
    return aside.textContent()
  }

  const lines = new Set()
  for (const kind of ['image', 'video']) {
    await ready()
    assert.equal(await page.locator('[data-pet-visiting]').count(), 0, 'Loading existing work is not generation')
    await page.evaluate(type => window.petTest.start('shot-1', type), kind)
    await page.locator('[data-node-id="shot-1"][data-status="running"]').waitFor()
    await page.evaluate(() => window.petTest.finishNode('shot-1'))
    await page.locator('[data-node-id="shot-1"][data-status="success"]').waitFor()
    if (kind === 'video') {
      await page.waitForFunction(() => document.querySelector('[data-node-id="shot-1"] video')?.readyState >= 2)
    }
    const after = await snapshot()
    const first = await peek('shot-1', kind)
    lines.add(first)
    if (kind === 'image') {
      await page.waitForFunction(line => {
        const bubble = document.querySelector('[data-pet-visiting="shot-1"] .pet-aside')
        return bubble?.textContent && bubble.textContent !== line
      }, first)
      await page.locator('[data-pet-visiting="shot-1"] .pet-lookout[data-face="yes"]').waitFor()
    }
    assert.deepEqual(await snapshot(), after, 'The visit leaves media, nodes, history and viewport intact')
    const before = await shot.boundingBox()
    await page.mouse.move(530, 618)
    if (kind === 'video') await page.keyboard.down('Control')
    await page.mouse.wheel(0, -115)
    if (kind === 'video') await page.keyboard.up('Control')
    await page.waitForFunction(({ width, y, zoom }) => {
      const rect = document.querySelector('[data-node-id="shot-1"]').getBoundingClientRect()
      return Math.abs(zoom ? rect.width - width : rect.y - y) > 5
    }, { ...before, zoom: kind === 'video' })
    await page.locator('[data-canvas-pet]:not([data-pet-visiting])').waitFor({ timeout: 1000 })
    await noRequests()
  }
  assert.equal(lines.size, 2, 'A video and a picture should inspire different reactions')

  // One direction asks her to look. The other hands the card to the chat.
  const drag = async (from, to, x, y) => {
    await page.mouse.move(...await point(from))
    await page.mouse.down()
    await page.mouse.move(...await point(to, x, y), { steps: 12 })
    await page.mouse.up()
  }
  const subject = page.locator('[data-pet-chat] [data-pet-node-preview="shot-1"]')
  for (const reducedMotion of ['no-preference', 'reduce']) {
    await page.emulateMedia({ reducedMotion })
    await ready()
    const before = await snapshot()
    if (reducedMotion === 'reduce') await drag(actor, shot, .7, .08)
    else await drag(actor, shot)
    await peek('shot-1', 'dropped-' + reducedMotion)
    if (reducedMotion === 'reduce') assert.equal(await actor.getAttribute('data-pet-edge'), 'top')
    assert.equal(await page.locator('[data-pet-chat]').count(), 0)
    if (reducedMotion === 'no-preference') {
      await actor.click()
      await actor.locator('[data-pet-effect="hearts"]').waitFor({ state: 'attached' })
      await page.waitForFunction(() => document.querySelector('.pet-lookout[data-duck]'))
      await actor.locator('.pet-aside').waitFor()
    }
    assert.deepEqual(await snapshot(), before)
    // The first pointerup must not forget the card, even if there's no animated pat.
    await actor.dblclick()
    await subject.waitFor()
    await noRequests()
  }
  await ready()
  const beforeHandoff = await snapshot()
  await drag(shot, actor)
  await subject.waitFor()
  assert.deepEqual(await snapshot(), beforeHandoff)
  await noRequests()

  // When the glass scene follows the pointer, the node moves by a few
  // pixels even though the viewport and graph haven't changed.
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.evaluate(() => localStorage.setItem('oxlyc.canvas-appearance.v1', JSON.stringify({
    style: 'solid', color: 'lightPurple', starfield: true, starfieldStyle: 'foliage',
  })))
  await ready()
  await page.locator('[data-foliage-surface]').waitFor()
  await drag(actor, shot, .04, .3)
  await peek('shot-1', 'left')
  assert.equal(await actor.getAttribute('data-pet-edge'), 'left')
  const start = await shot.boundingBox()
  await page.mouse.move(1120, 630)
  await page.waitForFunction(x => Math.abs(document.querySelector('[data-node-id="shot-1"]').getBoundingClientRect().x - x) > 2, start.x)
  await page.mouse.move(120, 135)
  await page.waitForFunction(x => document.querySelector('[data-node-id="shot-1"]').getBoundingClientRect().x < x - 2, start.x)
  const resting = await actor.boundingBox()
  assert.ok(Math.abs(resting.x + resting.width + 4 - (await shot.boundingBox()).x) < 1, 'Fingers follow the frame')
  await actor.locator('.pet-lookout[data-face="smug"]').waitFor()
  await noRequests()
  console.log('PASS image and video visits, clickable edges, pan, zoom, pet drop, discovery, chat context, reduced motion and reverse handoff')
})
