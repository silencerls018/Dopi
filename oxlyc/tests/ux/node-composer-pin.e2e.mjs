/* global document, interactionTest */
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-node-interactions.fixture.tsx', 'node-composer-pin', async (page, { base, output }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.route('**/image/*.png', route => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="500" height="300"><rect width="500" height="300" fill="#455361"/></svg>',
  }))
  const node = page.locator('[data-node-id="node-0"]')
  const button = name => node.getByRole('button', { name, exact: true })
  const pin = button('参数框常驻')
  const pinned = () => pin.getAttribute('aria-pressed')
  const shot = async name => page.screenshot({ path: path.join(output, name + '.png'), clip: await node.boundingBox() })

  async function checkTargets(...targets) {
    const boxes = []
    for (const target of targets) {
      const box = await target.evaluate(el => {
        const { left, top, right, bottom, width, height } = el.getBoundingClientRect()
        const name = el.getAttribute('aria-label') || el.textContent
        if (el.matches('button')) {
          for (const x of [0.25, 0.5, 0.75]) for (const y of [0.25, 0.5, 0.75]) {
            const hit = document.elementFromPoint(left + width * x, top + height * y)
            if (!el.contains(hit)) throw new Error(name + ' hit ' + (hit?.closest('button')?.getAttribute('aria-label') || hit?.tagName))
          }
        }
        return { name, left, top, right, bottom }
      })
      for (const other of boxes) {
        assert.ok(box.left >= other.right || box.right <= other.left || box.top >= other.bottom || box.bottom <= other.top,
          box.name + ' overlaps ' + other.name)
      }
      boxes.push(box)
    }
  }

  for (const [zoom, width, grid] of [[1, 1400, 2], [0.35, 600, 3], [1.5, 1400, 3], [2, 1400, 2]]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(`${base}?zoom=${zoom}`)
    await pin.waitFor()
    await checkTargets(pin)
    const initial = await pinned()
    await pin.click()
    assert.notEqual(await pinned(), initial)
    await pin.click()
    assert.equal(await pinned(), initial)

    await button('裁剪').click()
    const cancel = button('取消')
    const crop = button('确认裁剪')
    await checkTargets(pin, cancel, crop)
    if (zoom === 1) await shot('crop')
    await pin.click()
    assert.notEqual(await pinned(), initial)
    assert.ok(await crop.isVisible())
    await pin.click()
    await cancel.click()
    assert.equal(await crop.count(), 0)
    assert.equal(await pinned(), initial)
    await button('裁剪').click()
    await crop.click()
    await page.waitForFunction(() => interactionTest.canvas.getState().nodes[0].meta.source === 'image-crop')
    assert.equal(await pinned(), initial)

    const expand = button('展开堆叠图片')
    await expand.click()
    const primary = node.getByText('主图', { exact: true })
    await primary.waitFor()
    // The second image springs out of the main tile. Measure once it is beside it.
    await page.waitForFunction(() => {
      const node = document.querySelector('[data-node-id="node-0"]')
      const tile = node.querySelector('[role="listitem"]')
      return tile && tile.getBoundingClientRect().left >= node.getBoundingClientRect().right
    })
    await checkTargets(pin, primary, button('收起堆叠图片'))
    if (zoom === 1) await shot('stack')
    await button('收起堆叠图片').click()
    await button('切图').click()
    await node.getByRole('menuitem', { name: grid === 2 ? /四视图/ : /九宫格/ }).click()
    const split = button('确认切图')
    await checkTargets(pin, cancel, split)
    if (zoom === 1) await shot('split')
    await split.click()
    await page.waitForFunction(n => interactionTest.canvas.getState().nodes[0].meta.gridSize === n, grid)
    assert.equal(await pinned(), initial)
    assert.equal(await page.evaluate(() => interactionTest.canvas.getState().nodes[0].history.length), grid * grid + 2)
    await expand.waitFor()
    assert.equal(await page.evaluate(() => interactionTest.audit.generationRequests), 0)
    console.log(`PASS zoom ${zoom}, width ${width}: pin, crop, stack, ${grid}x${grid} split`)
  }

  await page.goto(base)
  await pin.waitFor()
  for (const kind of ['asset', 'character', 'scene', 'image']) {
    await page.evaluate(kind => interactionTest.canvas.getState().updateNode('node-0', {
      kind, renderKind: kind === 'image' ? 'character-card' : undefined,
    }), kind)
    await button('裁剪').click()
    await checkTargets(pin, button('取消'), button('确认裁剪'))
    await button('取消').click()
    await checkTargets(pin)
  }
  console.log('PASS crop controls on assets, character and scene cards, and images with a card layout')
})
