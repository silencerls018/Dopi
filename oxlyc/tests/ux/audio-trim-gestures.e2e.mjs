// node tests/ux/audio-trim-gestures.e2e.mjs
/* global document, window */
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/audio-silence.fixture.tsx', 'audio-trim-gestures', async (page, { base, output }) => {
  page.setDefaultTimeout(10000)
  await page.goto(base + '?sample=no-padding')
  const dialog = page.getByRole('dialog', { name: '裁剪音频' })
  const button = name => dialog.getByRole('button', { name, exact: true })
  const field = name => dialog.getByRole('textbox', { name, exact: true })
  const start = field('起点（秒）'), end = field('终点（秒）')
  const audio = dialog.locator('audio')
  const track = dialog.locator('.audio-trim-track')
  await dialog.locator('[data-waveform-status=ready]').waitFor()
  assert.equal(await dialog.locator('.audio-waveform-player[data-palette], .audio-tide').count(), 0, 'Trim keeps its sample-aligned, uncolored editor')
  const sourceUrl = await audio.getAttribute('src')
  const duration = await audio.evaluate(a => a.duration)
  assert.equal(duration, 8)
  // Capture before application listeners can stop propagation. Inspect the
  // finished events later so Chromium's menu cannot silently reappear.
  await track.evaluate(el => {
    window.trimMenus = []
    el.addEventListener('contextmenu', event => window.trimMenus.push(event), true)
  })
  const range = async () => (await Promise.all([start.inputValue(), end.inputValue()])).map(Number)
  const expectRange = async (from, to) => {
    const actual = await range()
    // Chromium rounds pointer coordinates to pixels on some platforms.
    assert.ok(Math.abs(actual[0] - from) < .02 && Math.abs(actual[1] - to) < .02,
      'expected ' + from + '–' + to + ', got ' + actual.join('–'))
    return actual
  }
  const hit = async (seconds, mouseButton = 'right') => {
    const box = await track.boundingBox()
    await page.mouse.click(box.x + box.width * seconds / duration, box.y + box.height / 2, { button: mouseButton })
  }
  const drag = async (from, to, mouseButton, shift = false) => {
    const box = await track.boundingBox()
    const x = t => box.x + box.width * t / duration
    const y = box.y + box.height / 2
    if (shift) await page.keyboard.down('Shift')
    await page.mouse.move(x(from), y)
    await page.mouse.down({ button: mouseButton })
    await page.mouse.move(x(to), y, { steps: 8 })
    await page.mouse.up({ button: mouseButton })
    if (shift) await page.keyboard.up('Shift')
  }
  const playingFrom = seconds => page.waitForFunction(t => {
    const a = document.querySelector('audio')
    return !a.paused && a.currentTime >= t - .03 && a.currentTime < t + .6
  }, seconds, { polling: 20 })
  const stoppedAt = seconds => page.waitForFunction(t => {
    const a = document.querySelector('audio')
    return a.paused && Math.abs(a.currentTime - t) < .03
  }, seconds, { polling: 20 })

  await hit(2)
  await expectRange(2, 8)
  assert.match(await dialog.locator('.audio-trim-range-status').textContent(), /右键.*终点/)
  await hit(6)
  const selection = await expectRange(2, 6)
  await hit(1, 'left')
  await playingFrom(1)
  await hit(6.75, 'left')
  await playingFrom(6.75)
  await hit(5.5, 'left')
  await playingFrom(5.5)
  await stoppedAt(selection[1])
  assert.deepEqual(await range(), selection, 'auditioning inside and outside the cut preserves both endpoints')
  await button('试听选段').click()
  await playingFrom(selection[0])
  await hit(3, 'middle')
  assert.equal(await audio.evaluate(a => a.paused), true)
  await hit(3, 'middle')
  assert.equal(await audio.evaluate(a => a.paused), false)
  await page.keyboard.press('Space')
  assert.equal(await audio.evaluate(a => a.paused), true)

  await hit(4)
  await expectRange(0, 8)
  await hit(6.5)
  await expectRange(6.5, 8)
  await hit(1.5)
  await expectRange(1.5, 6.5)
  await hit(4)
  await expectRange(0, 8)

  await hit(3)
  await button('重置选段').click()
  await hit(4)
  await expectRange(4, 8)
  const ruler = dialog.locator('.audio-trim-ruler')
  const rulerBox = await ruler.boundingBox()
  await page.mouse.click(rulerBox.x + rulerBox.width * .625, rulerBox.y + 2)
  await playingFrom(5)
  await expectRange(4, 8)
  await end.fill('7')
  await hit(2)
  await expectRange(2, 8)
  await drag(2, 2.5, 'left')
  await expectRange(2.5, 8)
  await hit(1)
  await expectRange(1, 8)
  await button('重置选段').click()

  await drag(6, 2, 'right')
  await expectRange(2, 6)
  await drag(1.25, 5.5, 'left', true)
  await expectRange(1.25, 5.5)
  await drag(3, 4, 'left')
  await stoppedAt(4)
  await expectRange(1.25, 5.5)

  await button('重置选段').click()
  await hit(2.5)
  await hit(5.75)
  const [from, to] = await expectRange(2.5, 5.75)
  assert.ok(await page.evaluate(() => window.trimMenus.length > 0 && window.trimMenus.every(e => e.defaultPrevented)),
    'right-click and drag should never open the context menu')
  assert.deepEqual(await page.evaluate(() => window.trimAudit), { calls: [], saved: 0 })
  await dialog.screenshot({ path: path.join(output, 'selection.png'), animations: 'disabled' })
  await button('另存为新音频').click()
  await dialog.waitFor({ state: 'hidden' })
  const { saved, calls } = await page.evaluate(() => window.trimAudit)
  assert.equal(saved, 1)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].sourceUrl, sourceUrl)
  assert.deepEqual([calls[0].startSeconds, calls[0].endSeconds], [from, to])
  console.log('PASS: click-to-play, selection playback, A/B/set-clear, reverse cuts, drags, reset, manual edits and exact trim request')
})
