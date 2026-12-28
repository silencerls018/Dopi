import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/node-generation-memory.fixture.tsx', 'node-generation-memory', async (page, { base }) => {
  await page.goto(base)
  const button = name => page.getByRole('button', { name, exact: true })
  const add = kind => button(kind === 'video' ? '新建视频' : '新建图片').click()
  const model = button('模型')
  const summary = button('生成参数')
  const panel = page.getByRole('dialog', { name: '生成参数面板' })
  const choose = async (label, settings) => {
    await model.click()
    await page.getByRole('option', { name: label }).click()
    await summary.click()
    for (const name of settings) await panel.getByRole('button', { name, exact: true }).click()
    await page.keyboard.press('Escape')
    await panel.waitFor({ state: 'hidden' })
  }
  const snapshot = () => page.evaluate(() => globalThis.memoryNodes().map(({ modelKey, modelVendor, ratio, resolution, duration }) =>
    ({ modelKey, modelVendor, ratio, resolution, duration })))
  const video = { modelKey: 'video-B', modelVendor: 'fixture', ratio: '9:16', resolution: '1080p', duration: '5' }
  const image = { modelKey: 'image-B', modelVendor: 'libtv-live', ratio: '16:9', resolution: '4K', duration: undefined }
  const checkNewNodes = async () => {
    await add('video')
    await model.filter({ hasText: 'Video B' }).waitFor({ timeout: 4000 })
    assert.equal(await model.innerText(), 'Video B')
    assert.match(await summary.getAttribute('title'), /9:16 · 1080p · 5s/)
    await add('image')
    await model.filter({ hasText: 'Image B' }).waitFor({ timeout: 4000 })
    assert.equal(await model.innerText(), 'Image B')
    assert.match(await summary.getAttribute('title'), /16:9 · 4K/)
    assert.deepEqual((await snapshot()).slice(-2), [video, image])
  }

  await add('video')
  assert.equal(await model.innerText(), 'Video A')
  await choose('Video B', ['9:16', '1080p', '12'])
  await add('image')
  assert.equal(await model.innerText(), 'Image A')
  await choose('Image B', ['16:9', '4K'])
  const originals = [{ ...video, duration: '12' }, image]
  assert.deepEqual(await snapshot(), originals)
  await checkNewNodes()
  assert.deepEqual((await snapshot()).slice(0, 2), originals, 'New nodes must not rewrite the earlier shots')

  // Reload the same isolated origin. The graph starts empty, so no earlier node can supply the defaults.
  await page.reload()
  await button('新建视频').waitFor()
  assert.deepEqual(await snapshot(), [])
  await checkNewNodes()
  // Startup can race the first click. Exercise the path where the catalog only
  // starts loading after a new node has been added to an empty graph.
  await page.goto(new URL('?cold', base).href)
  await button('新建视频').waitFor()
  await checkNewNodes()
  console.log('PASS: image and video remember separate models, ratios and resolutions after reload. Video duration resets.')

  const ratioButton = name => panel.getByRole('button', { name, exact: true })
  const closePanel = async () => {
    await page.keyboard.press('Escape')
    await panel.waitFor({ state: 'hidden' })
  }
  // A fixed list still accepts explicit requests. Only 6:11 needs automatic sizing.
  await summary.click()
  await ratioButton('9:16').waitFor()
  assert.equal(await panel.getByRole('button', { name: /6:11/ }).count(), 0)
  for (const value of ['1:2', '9:21', '9:16']) {
    await ratioButton(value).click({ timeout: 4000 })
    assert.equal(await ratioButton(value).getAttribute('aria-pressed'), 'true')
    const sent = await page.evaluate(() => globalThis.previewRequest())
    assert.equal(sent.ratio, value)
    assert.ok(!sent.prompt.includes(value))
    assert.ok((await summary.getAttribute('title')).includes(value))
  }
  await closePanel()

  const libImage = 'Lib Image 2.6 Fast'
  await model.click()
  await page.getByRole('option', { name: libImage }).click()
  const checkRatio = async value => {
    const { modelKey, modelVendor, ratio, aspect_ratio } = await page.evaluate(() => globalThis.memoryNodes().at(-1))
    assert.equal(modelKey, 'lib-image-2.6-a')
    assert.equal(modelVendor, 'libtv-live')
    assert.equal(ratio, value)
    assert.equal(aspect_ratio, value)
    const sent = await page.evaluate(() => globalThis.previewRequest())
    assert.equal(sent.ratio, value === '6:11' ? 'auto' : value)
    assert.equal(sent.prompt.includes('6:11'), value === '6:11')
  }
  for (const value of ['1:2', '6:11', '9:21']) {
    await summary.click()
    await ratioButton(value).click({ timeout: 4000 })
    await checkRatio(value)
    await closePanel()

    await page.reload()
    await add('image')
    await model.filter({ hasText: libImage }).waitFor({ timeout: 4000 })
    await checkRatio(value)
    assert.ok((await summary.getAttribute('title')).includes(value))
    await summary.click()
    assert.equal(await ratioButton(value).getAttribute('aria-pressed'), 'true')
    assert.equal(await ratioButton('2K').count(), value === '6:11' ? 0 : 1)
    await closePanel()
  }
  console.log('PASS: LibTV portrait ratios survive reload and the approximate option requires automatic sizing.')
})
