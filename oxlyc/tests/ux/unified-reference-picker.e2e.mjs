import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/inline-node-composer.fixture.tsx', 'unified-reference-picker', async (page, { base, output }) => {
  page.setDefaultTimeout(7000)
  await page.setViewportSize({ width: 1440, height: 960 })
  await page.goto(base + '?preview')
  await page.evaluate(() => {
    const { imageReferences, load, portrait, canvas } = window.inlineTest
    window.oxlycDesktop.workspace = { listFiles: async () => ({ items: [
      { kind: 'image', name: '图纸.png', relativePath: 'assets/imported/图纸.png', updatedAt: '2020-01-01T00:00:00Z' },
    ], truncated: false }) }
    imageReferences()
    load(9)
    portrait()
    const store = canvas.getState(), current = store.nodes[0]
    store.updateNode('node-0', { size: { width: 600, height: 220 }, position: { x: 180, y: 120 }, prompt: '',
      meta: { ...current.meta, referenceImageUrls: [], referenceVideoUrls: [], referenceAudioUrls: [] } })
    const titles = ['夜巡机甲', '雾港远景', '林夏定妆', '引擎过载', '维修厂二楼', '飞行员三视图', '高空追逐', '登舰平台']
    const result = (id, minutes) => ({ id, type: 'image', url: location.origin + '/image/' + id + '.png',
      createdAt: Date.now() - minutes * 60000 })
    titles.forEach((title, i) => store.updateNode('node-' + (i + 1), { title, kind: 'image', status: 'success',
      position: { x: 2400, y: i * 450 }, result: result('main' + i, i * 5 + 1),
      history: i === 0 ? [result('old', 90)] : [] }))
  })
  const node = page.locator('[data-node-id="node-0"]'), editor = node.locator('.ProseMirror').first()
  const add = node.locator('[data-add-asset]').first(), picker = page.locator('.asset-picker')
  const labels = () => picker.locator('.rp-pick').evaluateAll(items => items.map(item => item.getAttribute('aria-label')))
  const checkControls = async () => {
    await picker.locator('.rp-import').waitFor()
    assert.equal(await picker.locator('.rp-bottom button').count(), 2)
    await picker.locator('.rp-pick').first().waitFor()
    assert.equal(await picker.locator('[data-picker-scope=quick]').getAttribute('aria-pressed'), 'true')
    assert.equal(await picker.getAttribute('data-picker-view'), 'grid')
  }
  await add.click()
  await checkControls()
  const fromPlus = await labels()
  assert.equal(fromPlus.length, 8)
  assert.equal(fromPlus[0], '夜巡机甲')
  await picker.screenshot({ path: path.join(output, 'grid.png') })
  await picker.getByRole('textbox').fill('图纸')
  await picker.locator('.rp-pick[aria-label^="图纸"]').waitFor()
  assert.equal(await picker.locator('[data-picker-scope=all]').getAttribute('aria-pressed'), 'true')
  await page.keyboard.press('Escape')
  await picker.waitFor({ state: 'detached' })
  await editor.click()
  await page.keyboard.type('@')
  await page.locator('[data-mention-list]').waitFor()
  await checkControls()
  assert.deepEqual(await labels(), fromPlus)
  await picker.locator('[data-picker-versions]').click()
  const versions = picker.locator('[data-picker-version]'), confirm = picker.locator('[data-picker-confirm]')
  assert.equal(await versions.count(), 2)
  await versions.last().click()
  await picker.screenshot({ path: path.join(output, 'compare.png') })
  await page.evaluate(() => {
    const store = window.inlineTest.canvas.getState(), source = store.nodes.find(n => n.id === 'node-1')
    store.updateNode(source.id, { result: { ...source.result, id: 'new', url: location.origin + '/image/new.png', createdAt: Date.now() },
      history: [source.result, ...source.history] })
  })
  await versions.nth(2).waitFor()
  assert.equal(await versions.last().getAttribute('aria-pressed'), 'true')
  await confirm.click()
  await editor.locator('[data-asset-mention]').waitFor()
  const state = () => page.evaluate(() => {
    const { nodes, edges } = window.inlineTest.canvas.getState()
    return { urls: nodes.find(n => n.id === 'node-0').meta.referenceImageUrls, edges: edges.length }
  })
  assert.deepEqual(await state(), { urls: [base + '/image/old.png'], edges: 0 })

  await add.click()
  await picker.locator('[data-picker-versions]').click()
  await versions.nth(1).click()
  await page.evaluate(() => {
    const store = window.inlineTest.canvas.getState(), source = store.nodes.find(n => n.id === 'node-1')
    store.updateNode(source.id, { history: source.history.filter(media => media.id !== 'main0') })
  })
  await picker.locator('[role="alert"]').waitFor()
  assert.equal(await confirm.count(), 0)
  assert.deepEqual(await state(), { urls: [base + '/image/old.png'], edges: 0 })
  await picker.locator('.rp-pick[aria-label="雾港远景"]').click()
  await confirm.click()
  await picker.waitFor({ state: 'detached' })
  assert.deepEqual(await state(), { urls: [base + '/image/old.png'], edges: 1 })
  // An older connected image beats the most recent unlinked result. The fixed
  // history is already assigned, but is not a live edge to the growing stack.
  await editor.click()
  await page.keyboard.press('End')
  await page.keyboard.type('@')
  await checkControls()
  const first = picker.locator('.rp-pick').first(), second = picker.locator('.rp-pick').nth(1)
  assert.equal(await first.getAttribute('aria-label'), '雾港远景')
  assert.match(await first.innerText(), /已连线/)
  assert.match(await second.innerText(), /已添加/)
  assert.equal(await second.getAttribute('aria-label'), '夜巡机甲')
  await picker.screenshot({ path: path.join(output, 'mention-priority.png') })
  await page.keyboard.press('Enter')
  await editor.locator('[data-asset-mention]').nth(1).waitFor()
  assert.deepEqual(await state(), { urls: [base + '/image/old.png'], edges: 1 })
  await add.click()
  await checkControls()
  assert.equal((await labels())[0], '夜巡机甲')
  assert.ok(!(await labels()).includes('雾港远景'))
  await picker.screenshot({ path: path.join(output, 'add-priority.png') })
  await picker.locator('[data-picker-scope=current]').click()
  assert.equal(await picker.locator('.rp-pick').count(), 2)
  await page.keyboard.press('Escape')
  assert.equal(await page.evaluate(() => window.inlineTest.audit.generationRequests), 0)
  console.log('PASS shared picker order, actions, history, regeneration and stale selection')
})
