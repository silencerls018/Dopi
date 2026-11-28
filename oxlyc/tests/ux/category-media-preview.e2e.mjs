import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

// Real node bodies and shared Space arbitration; no account or generation calls.
await withProductionFixture('tests/ux/inline-node-composer.fixture.tsx', 'category-media-preview', async (page, { base, output }) => {
  await page.setViewportSize({ width: 1560, height: 1080 })
  await page.route('**/image/**', route => route.fulfill({ contentType: 'image/svg+xml', body:
    '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><rect width="640" height="400" fill="#316879"/><rect width="320" height="400" fill="#f3ad72"/></svg>' }))
  await page.goto(base)
  await page.locator('[data-node-id="node-1"]').waitFor()
  const node = page.locator('[data-node-id="node-1"]')
  const dialog = page.locator('[role="dialog"][aria-modal="true"]')
  const stage = page.locator('[data-fixture-viewport]')
  const checks = []
  const cases = [
    ['image', 'shots', 'shot-frame'],
    ['character', 'cast', 'character-card'],
    ['scene', 'scene', 'scene-card'],
    ['image', 'cast', 'character-card'],
    ['image', 'scene', 'scene-card'],
    ['image', 'prop', 'prop-card'],
    ['keyframe', 'cast', 'character-card'],
    ['image', 'custom-test', 'prop-card'],
    ['image', 'audio', undefined],
    ['asset', 'cast', 'character-card'],
    ['asset', 'scene', 'scene-card'],
    ['asset', 'prop', 'prop-card'],
  ]
  const camera = async () => JSON.parse(await stage.getAttribute('data-fixture-viewport'))
  const mediaPoint = async () => {
    const box = await node.boundingBox()
    assert.ok(box)
    // The article also contains a pinned composer; aim inside the image itself.
    const point = { x: box.x + box.width / 2, y: box.y + 70 }
    await page.mouse.move(point.x, point.y)
    return point
  }
  const closePreview = async key => {
    await page.keyboard.press(key)
    await dialog.waitFor({ state: 'detached' })
  }
  for (const [kind, categoryId, renderKind] of cases) {
    for (const pinned of kind === 'asset' ? [false] : [true, false]) {
      const label = `${kind}/${categoryId}/${pinned ? 'pinned' : 'floating'}`
      await page.evaluate(({ kind, categoryId, renderKind }) => {
        const store = window.inlineTest.canvas.getState()
        const source = store.nodes.find(node => node.id === 'node-1')
        store.restoreSnapshot({ nodes: [{ ...source, kind, categoryId, renderKind,
          title: '分类图片', position: { x: 220, y: 150 }, size: { width: 400, height: 250 },
          prompt: '保留原有提示词和空格', meta: { modelKey: 'fixture-image-0', modelVendor: 'fixture' },
          status: 'success', history: [], result: { type: 'image', url: '/image/category-original.png', thumbnailUrl: '/thumbnail/result.png', createdAt: 1 },
        }], edges: [], groups: [], selectedNodeIds: [] })
        window.inlineTest.zoom(1)
        document.activeElement?.blur()
      }, { kind, categoryId, renderKind })
      if (kind !== 'asset') {
        await page.evaluate(() => window.inlineTest.canvas.getState().selectNode('node-1'))
        const composer = node.locator('[data-inline-composer]')
        await composer.waitFor()
        if (await composer.getAttribute('data-composer-pinned') !== String(pinned)) {
          await node.locator('[data-node-composer-pin]').click()
        }
        await page.evaluate(() => { window.inlineTest.canvas.getState().selectNode(''); document.activeElement?.blur() })
      }
      await mediaPoint()
      await page.keyboard.down('Space')
      assert.equal(await dialog.count(), 0, label + ': preview waits for release')
      await page.keyboard.up('Space')
      await dialog.waitFor({ state: 'visible', timeout: 3000 }).catch(error => {
        error.message = label + ': ' + error.message
        throw error
      })
      assert.match(await dialog.locator('img').getAttribute('src'), /\/image\/category-original\.png$/, label + ': original image, not thumbnail')
      await closePreview('Space')

      // The same visible body must also inherit double-click and Escape.
      const point = await mediaPoint()
      await page.mouse.dblclick(point.x, point.y)
      await dialog.waitFor({ state: 'visible' })
      await closePreview('Escape')

      const start = await mediaPoint(), before = await camera()
      await page.keyboard.down('Space')
      await page.waitForTimeout(300)
      await page.mouse.move(start.x + 36, start.y + 24, { steps: 4 })
      await page.keyboard.up('Space')
      await page.waitForTimeout(100)
      const after = await camera()
      assert.ok(Math.abs(after.offset.x - before.offset.x - 36) < 2, label + ': hold pans ' + JSON.stringify({ before, after }))
      assert.equal(await dialog.count(), 0, label + ': pan does not preview')
      await mediaPoint()
      await page.keyboard.down('Space'); await page.waitForTimeout(300); await page.keyboard.up('Space')
      assert.equal(await dialog.count(), 0, label + ': hold without movement does not preview')

      // A focused editor retains spaces even while the pointer is over media.
      if (kind !== 'asset') {
        await page.evaluate(() => window.inlineTest.canvas.getState().selectNode('node-1'))
        const editor = node.locator('.ProseMirror')
        await editor.waitFor()
        await editor.fill('提示词')
        await editor.press('End')
        await mediaPoint()
        await page.keyboard.press('Space')
        assert.equal(await editor.innerText(), '提示词 ')
        assert.equal(await dialog.count(), 0, label + ': editor does not preview')
        await page.evaluate(() => document.activeElement?.blur())
      }
      checks.push(label)
      if (kind === 'image' && categoryId === 'prop' && pinned) {
        await mediaPoint(); await page.keyboard.press('Space')
        await dialog.waitFor({ state: 'visible' })
        await page.screenshot({ path: path.join(output, 'prop-space-preview.png') })
        await closePreview('Escape')
      }
    }
  }
  fs.writeFileSync(path.join(output, 'evidence.json'), JSON.stringify({ passed: true, checks, generationCalls: 0 }, null, 2))
  console.log(`PASS: ${checks.length} category/kind/pinning combinations; Space open/close, double-click, Escape, original image, hold pan and editor Space.`)
})
