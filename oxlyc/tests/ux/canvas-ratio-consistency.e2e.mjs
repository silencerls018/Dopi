import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/inline-node-composer.fixture.tsx', 'canvas-ratio-consistency', async (page, { base, output }) => {
  await page.setViewportSize({ width: 1220, height: 1080 })
  await page.route('**/*', route => route.request().url().startsWith(base) ? route.continue() : route.abort())
  await page.goto(base)
  await page.locator('[data-node-id="node-1"]').waitFor()
  await page.evaluate(() => {
    const store = window.inlineTest.canvas.getState()
    const [, image] = store.nodes
    // Load a local 9:16 result into one ordinary image node. The other starts empty at 16:9.
    const sample = document.createElement('canvas')
    sample.width = 540
    sample.height = 960
    const ctx = sample.getContext('2d')
    ctx.fillStyle = '#17646E'
    ctx.fillRect(0, 0, sample.width, sample.height)
    ctx.fillStyle = 'white'
    ctx.textAlign = 'center'
    ctx.font = '48px sans-serif'
    ctx.fillText('9:16', 270, 480)
    const target = { ...image, title: '空白图片', size: { width: 340, height: 280 }, position: { x: 560, y: 378 } }
    const result = { ...target, title: '已有图片', id: 'result', position: { x: 110, y: 150 }, status: 'success',
      result: { type: 'image', url: sample.toDataURL(), createdAt: 1 },
      meta: { ...image.meta, aspect_ratio: '9:16', aspect_ratio_user_set: true } }
    store.restoreSnapshot({ nodes: [result, target], selectedNodeIds: [target.id], groups: [], edges: [] })
    store.selectNode(target.id)
    document.documentElement.dataset.mantineColorScheme = 'dark'
  })
  await page.waitForFunction(() => window.inlineTest.canvas.getState().nodes[0].meta.imageHeight === 960)
  const node = id => page.locator(`[data-node-id="${id}"]`)
  const summary = id => node(id).locator('[data-inline-summary]')
  const size = id => node(id).evaluate(el => {
    const { width, height } = el.getBoundingClientRect()
    return { width, height }
  })
  const ratio = async (id, value) => {
    await summary(id).click()
    await page.locator('.node-inline-parameter-grid').getByRole('button', { name: value, exact: true }).click()
    await page.keyboard.press('Escape')
    assert.ok((await summary(id).innerText()).includes(value))
  }
  const switchModel = async (id, option, key) => {
    await node(id).getByRole('button', { name: '模型', exact: true }).click()
    await page.getByRole('option', { name: option }).click()
    await page.waitForFunction(({ id, key }) => window.inlineTest.canvas.getState().nodes.find(n => n.id === id)?.meta.modelKey === key, { id, key })
    return summary(id).innerText()
  }

  const image = 'node-1'
  await ratio(image, '9:16')
  const resultSize = await size('result')
  const emptySize = await size(image)
  await page.screenshot({ path: path.join(output, 'portrait.png') })
  assert.ok(Math.abs(resultSize.width - resultSize.height * 9 / 16) < 1)
  assert.ok(Math.abs(resultSize.width - emptySize.width) < 1 && Math.abs(resultSize.height - emptySize.height) < 1,
    JSON.stringify({ resultSize, emptySize }))
  assert.match(await switchModel(image, /测试模型 B/, 'fixture-image-1'), /9:16/)
  assert.match(await switchModel(image, /General Image Pro/, 'fixture-image-pro'), /9:16/)
  assert.equal(await page.evaluate(() => window.inlineTest.canvas.getState().nodes[1].meta.ratio), '9:16')
  assert.deepEqual(await size(image), emptySize)
  await page.screenshot({ path: path.join(output, 'switched.png') })
  // Switching to a model without 21:9 must not submit the unsupported ratio or lose the preference.
  await ratio(image, '21:9')
  assert.doesNotMatch(await switchModel(image, /Z-image Turbo/, 'fixture-zimage'), /21:9/)
  assert.match(await switchModel(image, /General Image Pro/, 'fixture-image-pro'), /21:9/)
  // An explicit choice on the restricted model supersedes the remembered one.
  await switchModel(image, /Z-image Turbo/, 'fixture-zimage')
  await ratio(image, '3:4')
  assert.match(await switchModel(image, /General Image Pro/, 'fixture-image-pro'), /3:4/)
  await ratio(image, '9:16')
  assert.deepEqual(await size(image), emptySize)
  // A real image load should leave the selected node the same size without starting a paid task.
  await page.evaluate(id => {
    const store = window.inlineTest.canvas.getState()
    store.updateNode(id, { status: 'success', result: { ...store.nodes[0].result, id: 'new-result', createdAt: 2 } })
  }, image)
  await page.waitForFunction(() => window.inlineTest.canvas.getState().nodes[1].meta.imageHeight === 960)
  const loadedSize = await size(image)
  assert.ok(Math.abs(loadedSize.width - emptySize.width) < 1 && Math.abs(loadedSize.height - emptySize.height) < 1,
    JSON.stringify({ emptySize, loadedSize }))
  await ratio(image, '16:9')
  assert.deepEqual(await size(image), loadedSize, 'Next generation settings cannot stretch an existing result')

  await page.evaluate(() => {
    window.inlineTest.load()
    window.inlineTest.canvas.getState().selectNode('node-0')
  })
  const video = 'node-0'
  await ratio(video, '9:16')
  assert.match(await switchModel(video, /测试模型 B/, 'fixture-video-1'), /9:16/)
  assert.match(await switchModel(video, /Seedance 2.5/, 'fixture-seedance'), /9:16/)
  assert.equal(await page.evaluate(() => window.inlineTest.audit.generationRequests), 0)
  console.log('PASS: 9:16 loaded and empty node bounds', resultSize, emptySize, 'and image/video ratio retention across models')
})
