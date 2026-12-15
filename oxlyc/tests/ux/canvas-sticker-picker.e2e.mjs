/* global window, document, getComputedStyle, Image */
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-sticker-picker.fixture.tsx', 'canvas-sticker-picker', async (page, { base, output }) => {
  await page.route('**/image/*.png', route => route.fulfill({ contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="500" height="300"><rect width="500" height="300" fill="#375869"/></svg>' }))
  const node = page.locator('.generation-canvas-v2-node[data-node-id="node-0"]')
  const toggle = page.locator('[data-canvas-sticker-toggle]')
  const picker = page.locator('.canvas-sticker-picker')
  const choices = picker.locator('[data-sticker-choice]')
  const themes = new Set()
  for (const [theme, lang] of [['dark', 'zh-CN'], ['light', 'zh-CN'], ['dark', 'en']]) {
    await page.goto(`${base}?lang=${lang}`)
    await node.waitFor()
    await page.evaluate(theme => {
      window.interactionTest.canvas.getState().clearSelection()
      document.documentElement.dataset.mantineColorScheme = theme
      document.documentElement.dataset.theme = theme
    }, theme)
    await toggle.click()
    await picker.waitFor()
    await page.mouse.move(0, 0)
    const kinds = await choices.evaluateAll(els => els.map(el => el.dataset.stickerChoice))
    assert.deepEqual(kinds, [
      'approved', 'rejected', 'like', 'dislike', 'question', 'heart', 'star', 'spark', 'fire', 'idea', 'flag', 'smile',
    ], 'Preserve the sticker keys used in saved projects and the four-column keyboard order')
    const art = choices.locator('img.canvas-sticker-art:visible')
    assert.equal(await art.count(), kinds.length)
    const icons = await art.evaluateAll(async images => {
      await Promise.all(images.map(image => image.decode()))
      return images.map(image => image.src)
    })
    assert.equal(new Set(icons).size, kinds.length, 'Each choice has distinct artwork')
    await page.evaluate(() => document.fonts.ready)
    assert.match(await picker.getAttribute('aria-label'), lang === 'en' ? /[a-z]/i : /[\u4e00-\u9fff]/)
    assert.deepEqual(await choices.evaluateAll(buttons => buttons.filter(button =>
      [button, ...button.querySelectorAll('span')].some(el => el.scrollWidth > el.clientWidth + 1))
      .map(button => button.dataset.stickerChoice)), [], `No clipped labels in ${lang}`)
    themes.add(await picker.evaluate(el => getComputedStyle(el).color))
    const box = await picker.boundingBox()
    const viewport = page.viewportSize()
    assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width && box.y + box.height <= viewport.height,
      'The complete sticker picker fits in the viewport')
    const filename = lang === 'en' ? 'picker-en.png' : `picker-${theme}.png`
    await page.screenshot({ path: path.join(output, filename), animations: 'disabled',
      clip: { x: box.x - 10, y: box.y - 10, width: box.width + 20, height: box.height + 20 } })
    assert.equal(await picker.locator('.canvas-sticker-picker__footer span').evaluateAll(els =>
      new Set(els.map(el => el.offsetTop)).size), 1, 'The instructions fit on one line')
    if (lang === 'en') {
      await page.keyboard.press('ArrowDown')
      assert.equal(await picker.locator(':focus').getAttribute('data-sticker-choice'), 'question')
      await page.keyboard.press('Escape')
      assert.equal(await picker.count(), 0)
      continue
    }

    const bounds = await node.boundingBox()
    for (const [index, kind] of kinds.entries()) {
      if (index) await toggle.click()
      await picker.locator(`[data-sticker-choice="${kind}"]`).click()
      assert.equal(await toggle.getAttribute('aria-pressed'), 'true')
      const cursor = await node.evaluate(async el => {
        const cursor = getComputedStyle(el).cursor
        const url = cursor.match(/url\("(data:image\/svg\+xml[^"]+)"\)/)?.[1]
        if (!url) throw new Error('Missing sticker cursor')
        const image = new Image()
        image.src = url
        await image.decode()
        return { url, size: [image.naturalWidth, image.naturalHeight], centered: cursor.endsWith('22 22, crosshair') }
      })
      assert.deepEqual(cursor.size, [44, 44])
      assert.ok(cursor.centered, 'The stamp cursor is centered')
      await page.mouse.click(bounds.x + bounds.width * (index % 4 + .5) / 4,
        bounds.y + bounds.height * (Math.floor(index / 4) + .5) / 3)
      const stamp = node.locator(`[data-sticker-kind="${kind}"] img.canvas-sticker-art`)
      await stamp.waitFor()
      await stamp.evaluate(async (image, [iconUrl, cursorUrl]) => {
        // Compare the artwork before rasterization. Scaling a 44px cursor back
        // up to 52px changes the antialiasing around individual dots.
        const artwork = url => {
          const svg = new window.DOMParser().parseFromString(decodeURIComponent(url.split(',')[1]), 'image/svg+xml').documentElement
          svg.removeAttribute('width')
          svg.removeAttribute('height')
          return svg
        }
        const stamp = artwork(image.src)
        if (!stamp.isEqualNode(artwork(cursorUrl))) throw new Error('Different cursor and stamp artwork')
        if (!stamp.querySelector('g')?.isEqualNode(artwork(iconUrl).querySelector('g'))) throw new Error('Different picker and stamp dots')
        const icon = new Image()
        icon.src = iconUrl
        await Promise.all([image.decode(), icon.decode()])
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = 52
        const ctx = canvas.getContext('2d', { willReadFrequently: true })
        const paint = source => {
          ctx.clearRect(0, 0, 52, 52)
          ctx.drawImage(source, 0, 0, 52, 52)
        }
        paint(icon)
        if (ctx.getImageData(26, 2, 1, 1).data[3]) throw new Error('Picker icon has a backdrop')
        paint(image)
        const [r, g, b, a] = ctx.getImageData(26, 2, 1, 1).data
        if (a < 200 || Math.max(r, g, b) > 60 || ctx.getImageData(0, 0, 1, 1).data[3]) {
          throw new Error('Expected a dark disc with transparent corners')
        }
      }, [icons[index], cursor.url])
      await page.keyboard.press('Escape')
      assert.equal(await toggle.getAttribute('aria-pressed'), 'false')
      assert.doesNotMatch(await node.evaluate(el => getComputedStyle(el).cursor), /data:image\/svg\+xml/)
    }
    await page.mouse.move(0, 0)
    await node.screenshot({ path: path.join(output, `stamps-${theme}.png`), animations: 'disabled' })
    assert.equal(await page.evaluate(() => window.interactionTest.audit.generationRequests), 0)
  }
  assert.equal(themes.size, 2, 'Both light and dark picker styles rendered')
})
