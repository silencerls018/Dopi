/* global window, document, NodeFilter, CSSAnimation, getComputedStyle, innerWidth */
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-scene-generation.fixture.tsx', 'canvas-scene-generation', async (page, { base, output }) => {
  page.setDefaultTimeout(6000)
  const menu = page.locator('.canvas-scene-menu')
  const directory = page.locator('[data-scene-action="directory"]')
  const episode = n => '[data-episode="episode:' + n + '"]'
  const choice = key => '[data-choice="' + key + '"]'
  const start = (scene, kind) => page.evaluate(([s, k]) => window.sceneRuns.start(s, k), [scene, kind])
  const finish = (scene, kind, ok = true) => page.evaluate(([s, k, success]) => window.sceneRuns.finish(s, k, success), [scene, kind, ok])
  async function status(selector, phase) {
    await page.waitForFunction(([css, expected]) => document.querySelector(css)?.getAttribute('data-generation') === expected,
      [selector, phase])
    const mark = page.locator(selector).locator('.scene-generation-mark')
    if (phase) await mark.waitFor()
    else assert.equal(await mark.count(), 0, selector)
  }
  async function summary(phase, ...counts) {
    const row = menu.locator('.scene-generation-summary').filter({ hasText: phase })
    await row.waitFor()
    assert.deepEqual(await row.locator(':scope > span').allTextContents(), [phase, ...counts])
  }
  async function checkNumber(key, expected) {
    const button = page.locator(choice(key))
    const actual = await button.evaluate(el => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      let text
      while ((text = walker.nextNode()) && !/^\d+$/.test(text.textContent.trim())) { /* find the visual digits */ }
      const range = document.createRange()
      range.selectNodeContents(text)
      const digits = range.getBoundingClientRect()
      const cell = el.getBoundingClientRect()
      const mark = el.querySelector('.scene-generation-mark').getBoundingClientRect()
      // Rotation can enlarge the bounding box. Measure the actual circular footprint.
      const r = el.querySelector('.scene-generation-mark').clientWidth / 2
      const cx = mark.left + mark.width / 2
      const cy = mark.top + mark.height / 2
      return {
        number: text.textContent.trim(), centered: Math.abs(digits.left + digits.width / 2 - cell.left - cell.width / 2) < 1,
        corner: r > 0 && cx > cell.left + cell.width / 2 && cy < cell.top + cell.height / 2,
        clear: Math.hypot(Math.max(0, cx - digits.right), Math.max(0, digits.top - cy)) >= r - .5,
        fits: el.scrollWidth <= el.clientWidth + 1 && cx + r <= cell.right + 1 && cy - r >= cell.top - 1,
      }
    })
    assert.deepEqual(actual, { number: expected, centered: true, corner: true, clear: true, fits: true }, key + ' ' + JSON.stringify(actual))
  }
  const screen = async name => {
    assert(await menu.evaluate(el => el.clientWidth >= el.scrollWidth - 1 && el.getBoundingClientRect().x >= 0 &&
      el.getBoundingClientRect().right <= innerWidth))
    await menu.screenshot({ path: path.join(output, name + '.png') })
  }

  await page.goto(base)
  const first = page.locator(episode(1))
  const seven = page.locator(choice('1-7'))
  await first.click()
  assert.equal(await menu.getByRole('menuitem').count(), 50)
  await status(choice('1-7'), null)
  assert.equal(await seven.getAttribute('aria-current'), 'true')
  await start('1-7', 'video')
  await start('1-7', 'image')
  await start('1-7', 'audio')
  await status(episode(1), 'running')
  await status(choice('1-7'), 'running')
  await seven.hover()
  await summary('生成中', '视频 1', '图片 1', '声音 1')
  assert.equal(await seven.getAttribute('aria-label'), '1-7')
  assert.match(await seven.getAttribute('aria-description'), /生成中.*视频 1.*图片 1.*声音 1/)
  const running = [['1-5', 'image'], ['1-18', 'audio'], ['1-36', 'video']]
  for (const [scene, kind] of running) await start(scene, kind)
  for (const n of [1, 2, 6, 11, 15, 27, 35]) {
    await start('1-' + n, 'image')
    await finish('1-' + n, 'image')
  }
  await status(choice('1-1'), 'done')
  await checkNumber('1-1', '01')
  await checkNumber('1-7', '07')
  // Hold the cover request open so a fast local response cannot mask a full-panel overlay.
  await page.locator(choice('1-44')).hover()
  const thumb = menu.locator('.scene-picker-info .scene-picker-thumb')
  const loading = thumb.locator('.generation-canvas-v2-node__media-loading')
  let releaseCover
  const coverReady = new Promise(resolve => { releaseCover = resolve })
  await page.route('**/image/1-2image', async route => {
    await coverReady
    await route.continue()
  }, { times: 1 })
  try {
    await page.locator(choice('1-2')).hover()
    await loading.waitFor({ state: 'visible' })
    assert.deepEqual(await loading.boundingBox(), await thumb.boundingBox(), 'Loading must cover only the thumbnail')
  } finally {
    releaseCover()
  }
  await loading.waitFor({ state: 'detached' })
  await seven.hover()
  const motion = () => seven.evaluate(el => el.getAnimations({ subtree: true }).some(animation => animation instanceof CSSAnimation))
  assert(await motion())
  await screen('running')
  await page.mouse.move(1, 1)
  await page.keyboard.press('ArrowRight')
  await summary('生成中', '已完成', '当前选中')
  assert.equal(await seven.getAttribute('aria-current'), 'true')
  await screen('legend')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  assert.equal(await motion(), false)
  await status(choice('1-7'), 'running')
  for (const [scene, kind] of running) await finish(scene, kind)

  const batch = await page.evaluate(() => window.sceneRuns.enqueue('1-8'))
  await status(choice('1-8'), 'queued')
  await page.evaluate(id => window.sceneRuns.cancel(id), batch)
  await status(choice('1-8'), null)
  await page.locator(choice('1-8')).click()
  await first.click()
  assert.equal(await page.locator(choice('1-8')).getAttribute('aria-current'), 'true')
  await status(choice('1-7'), 'running')
  await finish('1-7', 'video')
  await finish('1-7', 'image')
  await status(choice('1-7'), 'running')
  await seven.hover()
  await summary('生成中', '声音 1')
  await finish('1-7', 'audio')
  await status(choice('1-7'), 'done')
  await status(episode(1), 'done')
  await summary('已完成', '视频 1', '图片 1', '声音 1')
  await screen('complete')
  await start('1-7', 'audio')
  await status(choice('1-7'), 'running')
  await finish('1-7', 'audio', false)
  await status(choice('1-7'), null)
  await status(episode(1), null)
  await start('1-7', 'audio')
  await finish('1-7', 'audio')
  await status(choice('1-7'), 'done')

  await page.keyboard.press('Escape')
  await start('2-2', 'video')
  await start('3-101', 'audio')
  await start('3-110', 'image')
  await finish('3-110', 'image')
  await page.locator('.canvas-scene-switcher').screenshot({ path: path.join(output, 'dock.png') })
  await directory.click()
  await status(choice('episode:1'), 'done')
  await status(choice('episode:2'), 'running')
  await status(choice('episode:3'), 'running')
  await status(choice('episode:4'), null)
  await page.locator(choice('episode:1')).hover()
  await summary('已完成', '视频 2', '图片 9', '声音 2')
  await screen('episodes')
  await page.locator(choice('episode:2')).click()
  await status(choice('2-2'), 'running')
  await finish('2-2', 'video')
  await status(choice('2-2'), 'done')
  await page.keyboard.press('Escape')
  await status(choice('episode:2'), 'done')
  await page.locator(choice('episode:3')).click()
  await page.setViewportSize({ width: 476, height: 650 })
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.scene-picker-options')).gridTemplateColumns.split(' ').length === 10)
  await page.locator(choice('3-101')).hover()
  await checkNumber('3-101', '101')
  await checkNumber('3-110', '110')
  await screen('three-digits')
  await page.setViewportSize({ width: 340, height: 650 })
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.scene-picker-options')).gridTemplateColumns.split(' ').length === 5)
  await checkNumber('3-101', '101')
  await screen('narrow')
  await finish('3-101', 'audio')
  await status(choice('3-101'), 'done')

  await page.setViewportSize({ width: 1100, height: 800 })
  await page.goto(base + '?light')
  await first.click()
  await status(choice('1-7'), null)
  await start('1-7', 'image')
  await start('1-6', 'video')
  await finish('1-6', 'video')
  await status(choice('1-7'), 'running')
  await status(choice('1-6'), 'done')
  await screen('light')
  await finish('1-7', 'image')
  await status(choice('1-7'), 'done')
  console.log('PASS: media generation, episode aggregation, inactive completion, retry, cancellation, narrow three-digit grids, themes and reduced motion')
}, { deviceScaleFactor: 1.5 })
