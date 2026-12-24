// Production-bundled real editor and synthetic assets; no user data.
import path from 'node:path'
import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/mention-popup-performance.fixture.tsx', 'mention-popup-regression', async (page, { base, output }) => {
  const open = async (query = '') => {
    await page.goto(base + '/' + query)
    await page.waitForFunction(() => window.mentionAudit?.editor)
    await page.locator('.ProseMirror').click()
    await page.keyboard.press('@')
    await page.locator('[data-mention-list]').waitFor()
    await page.locator('[data-mention-item]').first().waitFor()
  }
  const assertBounded = async () => {
    const rows = await page.locator('[data-mention-item]').count()
    assert(rows > 0 && rows <= 20, `Mounted ${rows} rows`)
  }
  await open()
  await assertBounded()
  assert.equal(await page.locator('[data-mention-item]').first().getAttribute('data-mention-group'), 'current')
  await page.locator('[data-picker-scope=all]').click()
  assert.match(await page.locator('[data-mention-kind=image]').innerText(), /3000/)
  assert.equal(await page.locator('[data-mention-group=current]').count(), 1)
  assert((await page.locator('[data-mention-group=canvas]').count()) > 0)
  await page.keyboard.press('ArrowUp') // Wrap to the last item, beyond the initial viewport.
  await page.locator('[data-mention-item=item-2999][aria-current=true]').waitFor()
  await assertBounded()
  await page.keyboard.press('Enter')
  await page.locator('[data-asset-mention]').waitFor()
  assert.equal(await page.evaluate(() => window.mentionAudit.selected.url), '/image/2999.png')
  assert.match(await page.locator('#prompt').innerText(), /asset:.*2999/)

  await open()
  await page.locator('[data-picker-scope=all]').click()
  await page.locator('[data-mention-scroll]').evaluate((element) => { element.scrollTop = element.scrollHeight })
  await page.locator('[data-mention-item=item-2999]').waitFor()
  await page.keyboard.type('asset-2999')
  await page.waitForFunction(() => document.querySelectorAll('[data-mention-item]').length === 1)
  await page.locator('[data-mention-item=item-2999]').click()
  assert.equal(await page.evaluate(() => window.mentionAudit.selected.key), 'item-2999')

  await open()
  await page.locator('[data-mention-kind=audio]').click()
  await page.locator('[data-mention-item=audio]').waitFor()
  await page.keyboard.press('ArrowLeft')
  await page.locator('[data-mention-item=video]').waitFor()
  await page.keyboard.press('ArrowLeft')
  await page.locator('[data-mention-item=item-0]').waitFor()
  await page.keyboard.type('no-such-asset')
  await page.waitForFunction(() => document.querySelectorAll('[data-mention-item]').length === 0)
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !document.querySelector('[data-mention-list]'))

  await open('?local=1')
  await page.waitForFunction(() => document.querySelector('[data-mention-item] img')?.getAttribute('src')?.startsWith('/thumbnail/'))
  const localState = await page.evaluate(() => ({
    requests: window.mentionAudit.requests,
    sources: Array.from(document.querySelectorAll('[data-mention-item] img')).map((image) => image.getAttribute('src')),
  }))
  assert(localState.requests.length > 0 && localState.requests.length <= 20)
  assert(localState.requests.every((request) => request.profile === 'thumbnail' && request.projectId === 'source-project'))
  assert(localState.sources.every((url) => url.startsWith('/thumbnail/')))
  await page.keyboard.press('Enter')
  await page.locator('[data-asset-mention]').waitFor()
  assert.equal(await page.evaluate(() => window.mentionAudit.selected.url), 'oxlyc-local://asset/source-project/image-0.png')
  assert.match(await page.locator('#prompt').innerText(), /oxlyc-local/)
  await page.waitForFunction(() => document.querySelector('[data-asset-mention] img')?.getAttribute('src')?.startsWith('/thumbnail/'))

  await page.setViewportSize({ width: 390, height: 500 })
  await open('?local=1')
  await assertBounded()
  const bounds = await page.locator('[data-mention-list]').boundingBox()
  assert(bounds.x >= 0 && bounds.x + bounds.width <= 390 && bounds.y >= 0 && bounds.y + bounds.height <= 500)
  await page.screenshot({ path: path.join(output, 'small-viewport.png') })
  await page.setViewportSize({ width: 1100, height: 800 })
  await open('?visual=1')
  await page.evaluate(() => { document.documentElement.dataset.mantineColorScheme = 'dark'; document.body.style.background = '#211f1c' })
  await assertBounded()
  await page.locator('[data-mention-item] img').evaluateAll((images) => Promise.all(images.map((image) => image.decode())))
  const cards = page.locator('[data-mention-group=canvas]')
  const tiles = page.locator('[data-mention-item]')
  const [first, second, third, fourth, next] = await Promise.all([0, 1, 2, 3, 4].map(i => tiles.nth(i).boundingBox()))
  const scrollBox = await page.locator('[data-mention-scroll]').boundingBox()
  assert.equal(first.y, second.y)
  assert.equal(second.y, third.y)
  assert(first.x + first.width <= second.x && second.x + second.width <= third.x)
  assert.equal(third.y, fourth.y)
  assert(first.x >= scrollBox.x && fourth.x + fourth.width <= scrollBox.x + scrollBox.width)
  assert.equal(first.x, next.x)
  assert(first.y + Math.max(first.height, second.height, third.height) <= next.y)

  const currentCard = page.locator('[data-mention-item=item-0]')
  const title = await currentCard.getAttribute('title')
  assert.match(title, /898094980.*角色参考\.png$/)
  assert.equal(await currentCard.getAttribute('aria-label'), title)
  const name = currentCard.getByText(title, { exact: true })
  const label = await name.evaluate(element => ({
    lines: element.clientHeight / parseFloat(getComputedStyle(element).lineHeight),
    truncated: element.scrollWidth > element.clientWidth || element.scrollHeight > element.clientHeight,
    overflow: getComputedStyle(element).overflow,
  }))
  assert.equal(label.lines, 1)
  assert(label.truncated && label.overflow === 'hidden')

  // Portrait and landscape thumbnails must both fit above the caption, inside their cards.
  for (const card of [currentCard, cards.first()]) {
    const thumb = card.locator('img')
    const imageBox = await thumb.boundingBox()
    const cardBox = await card.boundingBox()
    const nameBox = await card.getByText(await card.getAttribute('title'), { exact: true }).boundingBox()
    assert.equal(await thumb.evaluate(image => getComputedStyle(image).objectFit), 'cover')
    assert(imageBox.height >= 90)
    assert(imageBox.width >= imageBox.height)
    assert(imageBox.x >= cardBox.x && imageBox.x + imageBox.width <= cardBox.x + cardBox.width)
    assert(imageBox.y >= cardBox.y && imageBox.y + imageBox.height <= nameBox.y)
    assert(nameBox.y + nameBox.height <= cardBox.y + cardBox.height)
  }
  await page.screenshot({ path: path.join(output, 'larger-thumbnails.png') })
  await page.locator('[data-picker-switch]').click()
  const preview = page.locator('[data-picker-preview] img')
  await preview.waitFor()
  assert.equal(await preview.evaluate(image => getComputedStyle(image).objectFit), 'contain')
  console.log('PASS: 3000 candidates, bounded DOM, keyboard, search, media tabs, cache, original identity, four-column cards and uncropped preview')
})
