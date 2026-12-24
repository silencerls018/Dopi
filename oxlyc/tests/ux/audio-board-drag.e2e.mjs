// node tests/ux/audio-board-drag.e2e.mjs
/* global getComputedStyle */
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'
import { checkCanvasSeekBand } from './audio-seek-band.mjs'

async function checkFrame(card) {
  const layers = await card.evaluate(node =>
    [node, node.querySelector('.orb-board-node-media'), node.querySelector('.audio-waveform-player')].map(el => {
      const css = getComputedStyle(el)
      return { layer: el.className, color: css.backgroundColor, image: css.backgroundImage,
        border: css.borderWidth, outline: css.outline, shadow: css.boxShadow }
    }))
  for (const { layer, color, image, border, outline, shadow } of layers) {
    assert.equal(color, 'rgba(0, 0, 0, 0)', layer + ' has a background')
    assert.equal(image, 'none', layer + ' paints a background image')
    assert.equal(border, '0px', layer + ' has a border')
    assert.match(outline, /none| 0px$|rgba\(0, 0, 0, 0\)/, layer + ' has a persistent mouse-selection outline')
    assert.equal(shadow, 'none', layer + ' casts a box shadow')
  }
}

async function checkGlow(card, expected, moves = expected) {
  const state = await card.evaluate(node => {
    const glow = node.querySelector('.audio-waveform-glow')
    if (!glow) return { visible: false }
    const css = getComputedStyle(glow), box = glow.getBoundingClientRect(), frame = node.getBoundingClientRect()
    return {
      visible: css.display !== 'none' && css.visibility === 'visible' && Number(css.opacity) > 0,
      pointer: css.pointerEvents, fill: css.fill,
      covers: box.width > frame.width * .9 && box.height > frame.height * .9,
      animated: glow.getAnimations({ subtree: true }).some(a => a.playState === 'running'),
    }
  })
  assert.equal(state.visible, expected, 'unexpected drag cue ' + JSON.stringify(state))
  if (expected) {
    assert.equal(state.pointer, 'none', 'light cannot intercept the pointer')
    assert.equal(state.fill, 'none', 'light does not paint a solid panel')
    assert.ok(state.covers, 'light follows the full card perimeter')
    assert.equal(state.animated, moves, 'perimeter light animation state')
  }
}

await withProductionFixture('tests/ux/audio-board-drag.fixture.tsx', 'audio-board-drag', async (page, { base, output }) => {
  page.setDefaultTimeout(6000)
  await page.setViewportSize({ width: 1260, height: 750 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  let generatedColors
  for (const view of ['generated', 'audio']) {
    await page.goto(view === 'audio' ? base + '?library&light' : base)
    const board = page.locator('[data-canvas-orb-board="' + view + '"]')
    const cards = board.locator('[data-orb-node][data-kind=audio]')
    const card = cards.first(), other = cards.nth(1)
    const media = card.locator('audio'), wave = card.getByRole('slider')
    const world = board.locator('[data-orb-board-world]')
    await other.locator('[data-waveform-status=ready]').waitFor()
    await card.locator('[data-waveform-status=ready]').waitFor()
    const colors = () => cards.locator('.audio-waveform-player').evaluateAll(nodes => nodes.map(n => n.dataset.palette))
    const initialColors = await colors()
    assert.ok(initialColors.every(Boolean))
    assert.equal(new Set(initialColors).size, 2)
    if (view === 'generated') generatedColors = initialColors
    else assert.deepEqual(initialColors, generatedColors, 'Asset and result boards share the same colors across themes')
    const camera = await world.getAttribute('style')
    const initial = await card.boundingBox()
    const lowerEdge = () => page.mouse.move(initial.x + initial.width / 2, initial.y + initial.height - 6)
    await page.mouse.move(20, 20)
    await checkFrame(card)
    await checkGlow(card, false)
    if (view === 'generated') {
      const image = board.locator('[data-orb-node][data-kind=image]')
      assert.ok(await image.evaluate(el => parseFloat(getComputedStyle(el).borderTopWidth) > 0), 'image cards retain their frame')
      await image.hover()
      await checkGlow(image, false)
    }

    await lowerEdge()
    await checkGlow(card, true)
    await checkGlow(other, false)
    await checkFrame(card)
    await page.screenshot({ path: path.join(output, view + '-move.png') })
    for (const selector of ['.audio-waveform-name', '.audio-waveform-toggle', '.audio-waveform-mute', '.audio-waveform-actions']) {
      await card.locator(selector).hover()
      await checkGlow(card, false)
    }
    await card.locator('.audio-waveform-name [role=button]').click()
    await card.locator('.audio-waveform-name input').waitFor()
    await checkGlow(card, false)
    await page.keyboard.press('Escape')
    await card.locator('.audio-waveform-name input').waitFor({ state: 'detached' })

    const box = await wave.boundingBox()
    const wavePoint = (fraction, steps = 1) => page.mouse.move(box.x + box.width * fraction, box.y + box.height / 2, { steps })
    await lowerEdge()
    await checkGlow(card, true)
    await wavePoint(.25)
    await card.locator('.audio-waveform-hover-time').waitFor()
    await checkGlow(card, false)
    await checkFrame(card)
    await page.screenshot({ path: path.join(output, view + '-seek.png') })
    const activeAudio = await media.elementHandle()
    await page.mouse.click(box.x + box.width * .25, box.y + box.height / 2)
    await page.waitForFunction(a => !a.paused && a.currentTime >= 2 && a.currentTime < 3, activeAudio)
    assert.equal(await card.getAttribute('data-selected'), 'true')
    await other.getByRole('slider').hover()
    await page.keyboard.press('Space')
    assert.equal(await media.evaluate(a => a.paused), true, 'Space stops playback over a different clip')
    assert.equal(await other.locator('audio').evaluate(a => a.paused), true, 'Space does not start the hovered clip')
    await page.mouse.click(box.x + box.width * .5, box.y + box.height / 2 - 11)
    await page.waitForFunction(a => !a.paused && a.currentTime >= 4 && a.currentTime < 5, activeAudio)
    await page.mouse.click(20, 20)
    await page.waitForFunction(a => a.paused, activeAudio)
    assert.equal(await card.getAttribute('data-selected'), 'false')
    await other.locator('.audio-waveform-toggle').click()
    assert.equal(await other.getAttribute('data-selected'), 'true')
    await other.getByRole('slider').click({ modifiers: ['Control'] })
    assert.equal(await other.getAttribute('data-selected'), 'false')
    assert.equal(await other.locator('audio').evaluate(a => a.paused), true, 'deselecting the player stops it')
    await wavePoint(.25)
    await page.mouse.down()
    await wavePoint(.75, 10)
    await checkGlow(card, false)
    assert.equal(await wave.evaluate(el => getComputedStyle(el).outlineStyle), 'none', 'scrubbing stays frameless')
    await page.mouse.up()
    await page.waitForFunction(a => Math.abs(a.currentTime - 6) < .1, await media.elementHandle())
    assert.equal(await wave.evaluate(el => getComputedStyle(el, '::after').content), 'none', 'mouse seeking leaves no keyboard cue')
    assert.deepEqual(await card.boundingBox(), initial, 'scrubbing leaves the card in place')
    const time = await media.evaluate(a => a.currentTime)
    const grip = card.locator('.audio-waveform-grip')
    await grip.hover()
    await checkGlow(card, true)
    assert.equal(await grip.evaluate(el => getComputedStyle(el).cursor), 'grab')
    const point = await grip.boundingBox()
    await page.mouse.down()
    await page.mouse.move(point.x + point.width / 2 + 65, point.y + point.height / 2 + 48, { steps: 10 })
    assert.equal(await board.locator('.orb-board-viewport').getAttribute('data-dragging'), 'true')
    await checkGlow(card, true)
    await page.screenshot({ path: path.join(output, view + '-dragging.png') })
    await page.mouse.up()
    await page.waitForFunction(([el, x, y]) => {
      const moved = el.getBoundingClientRect()
      return Math.abs(moved.x - x - 65) < 2 && Math.abs(moved.y - y - 48) < 2
    }, [await card.elementHandle(), initial.x, initial.y])
    assert.equal(await media.evaluate(a => a.currentTime), time, 'moving a card cannot seek')
    assert.deepEqual(await colors(), initialColors, 'Moving and seeking leave clip palettes unchanged')
    assert.equal(await media.evaluate(a => a.paused), true)
    assert.equal(await world.getAttribute('style'), camera, 'media interactions do not pan the board')
    assert.equal(await card.getAttribute('data-selected'), 'true')
    await page.mouse.move(20, 20)
    await checkGlow(card, false)
    await checkFrame(card)
    await grip.hover()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await checkGlow(card, true, false)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await checkGlow(card, true)
    await page.keyboard.down('Space')
    await checkGlow(card, false)
    const movedGrip = await grip.boundingBox()
    await page.mouse.move(movedGrip.x + movedGrip.width / 2 + 24, movedGrip.y + movedGrip.height / 2)
    await page.keyboard.up('Space')
    assert.equal(await media.evaluate(a => a.paused), true, 'panning does not trigger playback')
    await checkCanvasSeekBand(page, card)
    console.log('PASS ' + view + ': frameless audio, isolated drag light, controls, seeking, drag, reduced motion and Space')
  }
  await page.goto(base + '?library&performance')
  const card = page.locator('[data-orb-node][data-kind=audio]').first()
  await card.locator('.audio-waveform-grip').hover()
  await checkGlow(card, true, false)
  await card.getByRole('slider').hover()
  await checkGlow(card, false)
  console.log('PASS: performance mode uses a static cue that hides on the waveform')
  await page.clock.install()
  for (const mode of ['light', 'performance']) {
    await page.emulateMedia({ reducedMotion: mode === 'light' ? 'reduce' : 'no-preference' })
    await page.goto(base + '?library&arrivals&' + mode)
    const marked = page.locator('[data-audio-arrival=split]')
    await marked.nth(1).waitFor()
    assert.equal(await marked.count(), 2)
    assert.match(await page.locator('[data-audio-arrival=split][data-selected=true]').getAttribute('aria-label'), /山谷回声/)
    assert.ok(await marked.evaluateAll(nodes => nodes.every(el =>
      getComputedStyle(el, '::before').animationName === 'none' &&
      getComputedStyle(el.querySelector('.orb-audio-arrival-label')).pointerEvents === 'none')))
    await page.clock.fastForward(61_000)
    await marked.first().waitFor({ state: 'detached' })
    assert.equal(await page.locator('[data-orb-node][data-kind=audio]').count(), 2)
  }
  console.log('PASS: multiple arrivals mark both files, focus only the latest and expire in reduced motion and performance mode')
})
