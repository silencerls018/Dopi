// node tests/ux/audio-silence.e2e.mjs
/* global document, window */
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/audio-silence.fixture.tsx', 'audio-silence', async (page, { base, output }) => {
  page.setDefaultTimeout(10000)
  const dialog = page.getByRole('dialog', { name: '裁剪音频' })
  const button = name => dialog.getByRole('button', { name, exact: true })
  const field = name => dialog.getByRole('textbox', { name, exact: true })
  const start = field('起点（秒）'), end = field('终点（秒）')
  const trim = button('去首尾静音'), restore = button('恢复原选段')
  const audio = dialog.locator('audio')
  const range = async () => (await Promise.all([start.inputValue(), end.inputValue()])).map(Number)
  const audit = () => page.evaluate(() => window.trimAudit)
  const capture = async name => {
    assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'trim dialog fits its viewport')
    await dialog.screenshot({ path: path.join(output, name + '.png'), animations: 'disabled' })
  }
  const open = async query => {
    await page.goto(base + query)
    await dialog.locator('[data-waveform-status=ready]').waitFor()
    assert.deepEqual(await range(), [0, 8], 'analysis alone does not change the selection')
    assert.equal(await audio.evaluate(a => a.paused), true)
  }

  await open('')
  const sourceUrl = await audio.getAttribute('src')
  await capture('detected')
  await trim.click()
  const [from, to] = await range()
  // 8s / 1024 peak bins. Keep a breath on each side of the two phrases.
  assert.ok(from >= 1.10 && from <= 1.17, `expected pre-roll before 1.25s, got ${from}`)
  assert.ok(to >= 6.66 && to <= 6.74, `expected a tail after 6.5s, got ${to}`)
  assert.equal(await audio.evaluate(a => a.duration), 8, 'the unmodified source remains loaded')
  await capture('selected')

  const track = dialog.locator('.audio-trim-track')
  const box = await track.boundingBox()
  const point = seconds => box.x + box.width * seconds / 8
  const y = box.y + box.height / 2
  const handles = dialog.locator('.audio-trim-handle')
  await page.mouse.move(point(from) - 8, y)
  await dialog.locator('.audio-trim-readout').waitFor()
  assert.equal(await handles.first().evaluate(el => getComputedStyle(el, '::before').width), '1px')
  assert.equal(await handles.first().evaluate(el => getComputedStyle(el).cursor), 'ew-resize')
  await capture('start-line')
  await page.mouse.down()
  await page.mouse.up()
  assert.deepEqual(await range(), [from, to], 'pressing next to the thin line never snaps the boundary')
  await page.mouse.move(point(3.5), y)
  await dialog.locator('.audio-waveform-hover-time').waitFor()
  await page.mouse.down()
  await page.mouse.move(point(4), y, { steps: 4 })
  await page.mouse.up()
  assert.ok(Math.abs(await audio.evaluate(a => a.currentTime) - 4) < .02)
  assert.deepEqual(await range(), [from, to], 'scrubbing never moves either cut')

  await button('试听选段').click()
  await page.waitForFunction(t => {
    const a = document.querySelector('audio')
    return !a.paused && a.currentTime >= t && a.currentTime < t + .75
  }, from)
  await page.waitForFunction(() => {
    const a = document.querySelector('audio')
    return !a.paused && a.currentTime > 3 && a.currentTime < 5
  })
  await page.waitForFunction(t => {
    const a = document.querySelector('audio')
    return a.paused && Math.abs(a.currentTime - t) < .03
  }, to)
  await restore.click()
  assert.deepEqual(await range(), [0, 8])

  // The start/end controls remain individually reachable even when less than a pixel apart.
  await start.fill('3')
  await end.fill('3.01')
  for (const [origin, target] of [[point(3) - 6, point(2) - 6], [point(3.01) + 6, point(5) + 6]]) {
    await page.mouse.move(origin, y)
    await page.mouse.down()
    await page.mouse.move(target, y, { steps: 5 })
    await page.mouse.up()
  }
  const opened = await range()
  assert.ok(Math.abs(opened[0] - 2) < .02 && Math.abs(opened[1] - 5) < .02, `narrow range: ${opened}`)

  await start.fill('2')
  await end.fill('7.5')
  await trim.click()
  assert.deepEqual(await range(), [2, to], 'trim never extends a manual selection')
  await restore.click()
  assert.deepEqual(await range(), [2, 7.5], 'restore the precise previous selection')
  assert.deepEqual(await audit(), { calls: [], saved: 0 }, 'preview and undo never write a file')

  await button('重置选段').click()
  await trim.click()
  await field('新音频名称').fill('湖边对白 · 选段')
  await button('另存为新音频').click()
  await dialog.waitFor({ state: 'hidden' })
  const { calls, saved } = await audit()
  assert.equal(saved, 1)
  assert.equal(calls.length, 1, 'save one continuous range including the middle pause')
  const { requestId, ...request } = calls[0]
  assert.ok(requestId)
  assert.deepEqual(request, {
    projectId: 'audio-test', sourceUrl, audioTag: 'voice', name: '湖边对白 · 选段',
    startSeconds: from, endSeconds: to,
  })

  await page.setViewportSize({ width: 480, height: 900 })
  for (const [sample, message] of [['silent', '整段静音'], ['no-padding', '首尾没有可去除的静音']]) {
    await open('?light&sample=' + sample)
    await dialog.getByText(message).waitFor()
    assert.equal(await trim.isDisabled(), true)
    await start.fill('0.6')
    await end.fill('7.2')
    assert.equal(await trim.isDisabled(), true)
    assert.deepEqual(await range(), [.6, 7.2])
    assert.equal(await button('另存为新音频').isEnabled(), true)
    assert.deepEqual(await audit(), { calls: [], saved: 0 })
    await capture(sample)
  }
  console.log('PASS: precise and overlapping handles, independent seeking, stereo silence, middle pause, preview, restore, save, silent and unpadded recordings')
})
