import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/inline-node-composer.fixture.tsx', 'disconnected-mentions', async (page, { base }) => {
  page.setDefaultTimeout(8000)
  await page.goto(base)
  const node = page.locator('[data-node-id="node-0"]')
  const preview = node.locator('.node-inline-composer__prompt-preview')
  await preview.waitFor()
  const marker = url => '@[asset:' + encodeURIComponent(url) + ']'
  const kept = marker('/image/kept.png')
  const clip = marker('/video/clip.mp4')
  const original = kept + ' 海面 ' + clip + ' 日落 ' + clip
  await page.evaluate(prompt => {
    const store = window.inlineTest.canvas.getState()
    store.updateNode('node-0', { prompt, meta: { ...store.nodes[0].meta,
      modelKey: 'fixture-seedance', archetype: { id: 'libtv-seedance-25', modeId: 'multimodal' },
      referenceImageUrls: ['/image/kept.png'] } })
  }, original)
  const missing = '[data-asset-mention][data-disconnected]'
  await preview.locator(missing).nth(1).waitFor()
  assert.equal(await preview.locator(missing).count(), 2)
  await preview.click()
  const editor = node.locator('.ProseMirror')
  await editor.locator(missing).nth(1).waitFor()
  const clear = node.locator('[data-clear-disconnected-mentions]')
  await clear.waitFor()
  const attach = enabled => page.evaluate(enabled => {
    const store = window.inlineTest.canvas.getState()
    store.updateNode('node-0', { meta: { ...store.nodes[0].meta, referenceVideoUrls: enabled ? ['/video/clip.mp4'] : [] } })
  }, enabled)
  await attach(true)
  await clear.waitFor({ state: 'detached' })
  assert.equal(await editor.locator(missing).count(), 0)
  const prompt = () => page.evaluate(() => window.inlineTest.canvas.getState().nodes[0].prompt)
  assert.equal(await prompt(), original)
  await attach(false)
  await clear.click()
  await clear.waitFor({ state: 'detached' })
  assert.equal(await editor.locator('[data-asset-mention]').count(), 1)
  assert.equal(await prompt(), kept + ' 海面  日落 ')
  await editor.press('ControlOrMeta+z')
  await clear.waitFor()
  assert.equal(await prompt(), original)
})
