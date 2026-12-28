import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/inline-node-composer.fixture.tsx', 'card-mention-state', async (page, { base, output }) => {
  await page.setViewportSize({ width: 1560, height: 980 })
  await page.goto(base)
  const node = page.locator('[data-node-id="node-0"]')
  const preview = node.locator('.node-inline-composer__prompt-preview')
  await preview.waitFor()
  const marker = url => '@[asset:' + encodeURIComponent(url) + ']'
  const card = (id, name, project = 'fixture-project') =>
    marker('oxlyc-card://asset/' + project + '/' + encodeURIComponent(id) + '?name=' + encodeURIComponent(name))
  const prompt = card('gone', '装车台34') + ' 装车台前洒满晨光，' + card('prop', '小推车') + ' 停在一旁。\n'
    + card('prop:image:old', '旧版本') + ' ' + card('prop', '外部道具', 'other-project') + ' @普通文字 保持原样'
  await page.evaluate(prompt => {
    const pending = new Promise(resolve => { window.sendDirectory = resolve })
    window.oxlycDesktop.dramaAssets = { videoLibraryState: async () => structuredClone(await pending) }
    window.inlineTest.load(2, 'fixture-project')
    const store = window.inlineTest.canvas.getState()
    store.updateNode('node-0', { prompt, meta: { ...store.nodes[0].meta,
      modelKey: 'fixture-seedance', archetype: { id: 'libtv-seedance-25', modeId: 'multimodal' } } })
  }, prompt)
  const saved = () => page.evaluate(() => window.inlineTest.canvas.getState().nodes[0].prompt)
  const gone = '[data-drama-card-reference="gone"]'
  await preview.locator(gone).waitFor()
  assert.equal(await preview.locator(gone).getAttribute('data-card-state'), null)
  await page.evaluate(() => {
    window.directory = { cards: [{ id: 'prop', name: '小推车', category: 'prop', aliases: [], sceneIds: [], canvasIds: [] }], removed: [] }
    window.sendDirectory(window.directory)
  })
  async function checkTags(container) {
    const missing = container.locator('[data-card-state="unlinked"]')
    await missing.waitFor()
    assert.equal(await missing.innerText(), '@装车台34')
    assert.equal(await missing.getAttribute('contenteditable'), 'false')
    assert.equal(await missing.evaluate(el => getComputedStyle(el).borderTopStyle), 'dashed')
    assert.match(await missing.getAttribute('title'), /找不到这张资产卡/)
    const status = state => container.locator('[data-card-state="' + state + '"] [data-card-status]')
      .evaluate(el => getComputedStyle(el, '::after').content)
    assert.match(await status('unlinked'), /未关联/)
    assert.match(await status('card'), /未配图/)
    assert.equal(await container.locator('[data-card-state="card"]').evaluate(el => getComputedStyle(el).borderTopStyle), 'solid')
    assert.match(await status('missingVersion'), /版本不可用/)
    assert.match(await status('foreignCard'), /未关联/)
    assert.match(await container.locator('[data-card-state="foreignCard"]').getAttribute('title'), /另一个项目/)
    assert.match(await container.textContent(), /@普通文字 保持原样/)
    assert.equal(await container.locator('[data-disconnected]').count(), 0)
    assert.equal(await saved(), prompt)
  }
  await checkTags(preview)
  const upper = await preview.locator(gone).boundingBox()
  const lower = await preview.locator('[data-card-state="missingVersion"]').boundingBox()
  assert.ok(upper.y + upper.height < lower.y, 'Adjacent rows should leave space between the two warning borders')
  await preview.screenshot({ path: path.join(output, 'preview.png') })
  await page.evaluate(() => { document.documentElement.dataset.mantineColorScheme = 'dark' })
  await preview.screenshot({ path: path.join(output, 'preview-dark.png') })
  await preview.click()
  await checkTags(node.locator('.ProseMirror'))
  assert.equal(await node.locator('[data-clear-disconnected-mentions]').count(), 0)
  await node.locator('[data-inline-expand]').click()
  const expanded = page.locator('[data-expanded-node-prompt] .ProseMirror')
  await checkTags(expanded)
  await expanded.screenshot({ path: path.join(output, 'expanded.png') })
  await expanded.press('ControlOrMeta+End')
  await page.keyboard.insertText('。')
  await page.waitForFunction(expected => window.inlineTest.canvas.getState().nodes[0].prompt === expected, prompt + '。')
  const thumbnail = expanded.locator('[data-asset-mention][role="button"][aria-label^="@装车台34"]')
  // A failed read does not prove the card is missing. The next successful refresh can restore its thumbnail.
  await page.evaluate(() => {
    window.oxlycDesktop.dramaAssets.videoLibraryState = async () => { throw new Error('Offline') }
    window.dispatchEvent(new Event('focus'))
  })
  await expanded.locator(gone + ':not([data-card-state])').waitFor()
  await page.evaluate(() => {
    window.directory.cards.push({ id: 'gone', name: '装车台34', category: 'scene', aliases: [], sceneIds: [], canvasIds: [],
      imageUrl: location.origin + '/image/relinked.png' })
    window.oxlycDesktop.dramaAssets.videoLibraryState = async () => structuredClone(window.directory)
    window.dispatchEvent(new Event('focus'))
  })
  await thumbnail.waitFor()
  await thumbnail.locator('img').waitFor()
  assert.equal(await expanded.locator(gone).count(), 0)
  assert.equal(await saved(), prompt + '。')

  // Clearing an ordinary disconnected video must leave the missing card intact.
  await page.keyboard.press('Escape')
  await expanded.waitFor({ state: 'detached' })
  const keep = card('absent', '站台') + ' 镜头平移 '
  await page.evaluate(prompt => window.inlineTest.canvas.getState().updateNode('node-0', { prompt }),
    keep + marker('/video/absent.mp4'))
  await node.locator('[data-clear-disconnected-mentions]').click()
  await node.locator('.ProseMirror [data-card-state="unlinked"]').waitFor()
  assert.equal(await saved(), keep)
}, { deviceScaleFactor: 2 })
