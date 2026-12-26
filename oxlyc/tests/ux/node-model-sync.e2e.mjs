import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/node-model-sync.fixture.tsx', 'node-model-sync', async (page, { base, output }) => {
  await page.goto(base)
  await page.waitForFunction(() => window.modelSyncTest)
  const panel = page.locator('[data-node-id="target"] [data-inline-composer]')
  await panel.waitFor()
  await panel.locator('.node-inline-composer__prompt-preview').click()
  const snapshot = () => page.evaluate(() => window.modelSyncTest.snapshot())
  const checkStable = async (reference, expectedSeed = 1234) => {
    // ResizeObserver writes panel geometry once. Wait for both initialization
    // steps before measuring any writes while idle.
    await page.waitForFunction(() => {
      const meta = window.modelSyncTest.snapshot().node.meta
      return meta.inlineComposerHeight && meta.libtvSchema && meta.modelVendor
    }, undefined, { timeout: 5000 })
    assert.equal(await page.getByText('节点生成面板加载失败', { exact: true }).count(), 0)
    const before = await snapshot()
    assert.deepEqual(before.node.meta.archetype, { id: 'libtv-schema:lib-image-2.5-s', modeId: reference === 'none' ? 't2i' : 'i2i' })
    assert.deepEqual(before.node.meta.libtvSchema, await page.evaluate(() => window.modelSyncTest.schema))
    assert.equal(before.node.prompt, '保留这段提示词：窗前的女人，雨夜，16:9。')
    for (const [key, value] of Object.entries({ ratio: '16:9', resolution: '2K', seed: expectedSeed, userCustomField: 'keep-me' })) assert.equal(before.node.meta[key], value, key)
    if (reference === 'edge') assert.deepEqual(before.edges, [{ id: 'reference', source: 'source', target: 'target', mode: 'reference' }])
    if (reference === 'local') assert.deepEqual(before.node.meta.referenceImageUrls, ['/image/local-reference.png'])
    assert.equal(before.node.meta.modelVendor, 'libtv-live')
    assert.ok(before.writes < 10, `Unbounded meta writes: ${before.writes}`)
    await page.waitForTimeout(250)
    assert.equal((await snapshot()).writes, before.writes, 'Idle panels must not keep writing node metadata')
  }
  await checkStable('edge')
  for (const options of [{ reference: 'local' }, { reference: 'none' }, { reference: 'edge', vendorMissing: true },
    { reference: 'edge', empty: true }, { reference: 'edge', empty: true, omitSeed: true }, { reference: 'edge', synced: true }]) {
    await page.evaluate(options => window.modelSyncTest.load(options), options)
    await panel.locator('.node-inline-composer__prompt-preview').click()
    await page.waitForTimeout(250)
    // A missing model and a missing seed are independent. Initialize only the latter.
    await checkStable(options.reference, options.omitSeed ? 0 : 1234)
  }
  // Catalog refreshes with equal objects are no-ops; real schema changes still synchronize.
  const beforeRefresh = await snapshot()
  await page.evaluate(() => window.modelSyncTest.refreshSchema(false))
  await page.waitForTimeout(350)
  await checkStable('edge')
  assert.equal((await snapshot()).writes, beforeRefresh.writes)
  await page.evaluate(() => window.modelSyncTest.refreshSchema(true))
  await page.waitForFunction(() => window.modelSyncTest.snapshot().node.meta.libtvSchema.properties.modeType.items.image2image[1] === 10)
  const afterRefresh = await snapshot()
  assert.equal(afterRefresh.writes, beforeRefresh.writes + 1, 'Multiple mounted parameter sections must share one schema update')
  assert.equal(afterRefresh.node.meta.seed, 1234)
  await page.waitForTimeout(250)
  assert.equal((await snapshot()).writes, afterRefresh.writes)
  // Exercise the real model picker, not just metadata assignment.
  const beforeFavorite = await snapshot()
  await panel.getByRole('button', { name: '模型', exact: true }).click()
  await page.getByRole('button', { name: '收藏 Other Image', exact: true }).click()
  assert.equal(await page.getByRole('button', { name: '取消收藏 Other Image', exact: true }).getAttribute('aria-pressed'), 'true')
  assert.match(await page.getByRole('option').first().textContent(), /Other Image/)
  assert.deepEqual(await snapshot(), beforeFavorite, 'Favorite changes must not write node metadata, prompts or references')
  await page.getByRole('option', { name: /Other Image/ }).click()
  await page.waitForTimeout(250)
  const other = await snapshot()
  assert.equal(other.node.meta.modelKey, 'fixture-other')
  assert.equal(other.node.meta.modelVendor, 'fixture')
  assert.equal(other.node.meta.libtvSchema, undefined)
  await page.waitForTimeout(250)
  assert.equal((await snapshot()).writes, other.writes)
  await panel.getByRole('button', { name: '模型', exact: true }).click()
  await page.getByRole('option', { name: /Synced LibTV Image/ }).click()
  await page.waitForTimeout(250)
  const back = await snapshot()
  assert.equal(back.node.meta.modelVendor, 'libtv-live')
  assert.equal(back.node.meta.libtvSchema.properties.modeType.items.image2image[1], 10)
  assert.deepEqual(back.node.meta.archetype, { id: 'libtv-schema:lib-image-2.5-s', modeId: 'i2i' })
  await page.waitForTimeout(250)
  assert.equal((await snapshot()).writes, back.writes)
  assert.equal(await page.getByText('节点生成面板加载失败', { exact: true }).count(), 0)
  await page.screenshot({ path: path.join(output, 'synced-panel.png') })
  console.log('PASS: LibTV schema synchronization converges and preserves prompts, references and user parameters')
})
