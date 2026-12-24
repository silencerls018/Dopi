/* global window, getComputedStyle, StorageEvent */
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/audio-board-drag.fixture.tsx', 'orb-selection-focus', async (page, { base, output }) => {
  page.setDefaultTimeout(6000)
  await page.setViewportSize({ width: 1260, height: 750 })
  const choose = async mode => {
    await page.evaluate(mode => {
      const key = 'oxlyc.selection-focus.v1'
      localStorage.setItem(key, mode)
      window.dispatchEvent(new StorageEvent('storage', { key, newValue: mode }))
    }, mode)
    await page.locator(`.orb-board-viewport[data-selection-focus="${mode}"]`).waitFor()
  }
  const read = node => node.locator('[data-focus-body]').evaluate(el => {
    const style = getComputedStyle(el)
    return [style.maskImage, style.filter, Number(style.opacity)]
  })
  const clear = ['none', 'none', 1]
  for (const view of ['audio', 'generated']) {
    await page.goto(view === 'audio' ? base + '?library&light' : base)
    const board = page.locator(`[data-canvas-orb-board="${view}"]`)
    const cards = board.locator('[data-orb-node][data-kind=audio]')
    const first = cards.first(), second = cards.nth(1)
    const grip = card => card.locator('.audio-waveform-grip')
    const image = board.locator('[data-orb-node][data-kind=image]')
    for (const card of [first, second]) await card.locator('[data-waveform-status=ready]').waitFor()
    assert.equal(await board.locator('[data-selection-dimmed]').count(), 0)
    await grip(first).click()
    await page.mouse.move(10, 10)
    for (const mode of ['dots', 'mono', 'blur', 'wire', 'depth', 'current', 'link']) {
      await choose(mode)
      assert.deepEqual(await read(first), clear)
      const unfocused = await read(second)
      if (view === 'generated') assert.deepEqual(await read(image), unfocused)
      if (mode === 'dots') assert.match(unfocused[0], /radial-gradient/)
      if (mode === 'mono') assert.match(unfocused[1], /grayscale/)
      if (mode === 'blur') assert.match(unfocused[1], /blur/)
      if (mode === 'depth') assert.equal(unfocused[2], .23)
      if (mode === 'current') assert.equal(unfocused[2], .24)
      if (mode === 'link') assert.deepEqual(unfocused, clear)
      if (mode === 'wire') {
        assert.equal(unfocused[2], 0)
        assert.equal(await second.locator('.orb-board-node-media').evaluate(el => getComputedStyle(el, '::before').borderStyle), 'dashed')
      }
      if (['mono', 'wire', 'dots'].includes(mode)) await page.screenshot({ path: path.join(output, view + '-' + mode + '.png') })
      await second.getByRole('slider').hover()
      assert.deepEqual(await read(second), clear)
      await page.mouse.move(10, 10)
      assert.deepEqual(await read(second), unfocused)
    }
    await choose('dots')
    await grip(second).click({ modifiers: ['Shift'] })
    await page.mouse.move(10, 10)
    assert.equal(await board.locator('[data-selected=true]').count(), 2)
    assert.deepEqual(await read(second), clear)
    if (view === 'generated') assert.match((await read(image))[0], /radial-gradient/)
    await page.mouse.click(600, 650)
    assert.equal(await board.locator('[data-selection-dimmed]').count(), 0)
    assert.equal(await board.locator('[data-selected=true]').count(), 0)

    // One click on a visually de-emphasized waveform must both switch selection
    // and start playback at that time, without requiring a second click.
    await grip(first).click()
    for (const [mode, next, previous] of [['dots', second, first], ['mono', first, second]]) {
      await choose(mode)
      assert.equal(await next.getAttribute('data-selection-dimmed'), 'true')
      await next.getByRole('slider').click()
      await next.locator('[data-audio-playing=true]').waitFor()
      await page.mouse.move(10, 10)
      assert.equal(await next.getAttribute('data-selected'), 'true')
      assert.deepEqual(await read(next), clear)
      assert.ok(await next.locator('audio').evaluate(el => !el.paused && Math.abs(el.currentTime - el.duration / 2) < 1))
      assert.equal(await previous.locator('audio').evaluate(el => el.paused), true)
      assert.equal(await previous.getAttribute('data-selection-dimmed'), 'true')
    }
    await page.mouse.click(600, 650)
    assert.ok(await cards.locator('audio').evaluateAll(nodes => nodes.every(el => el.paused)))
    assert.equal(await board.locator('[data-selection-dimmed]').count(), 0)
  }
})
