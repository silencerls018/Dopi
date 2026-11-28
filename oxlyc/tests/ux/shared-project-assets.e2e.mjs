import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/shared-project-assets.fixture.tsx', 'shared-project-assets', async (page, { base }) => {
  await page.goto(base)
  const waitCount = async (count, consumers = 3) => page.waitForFunction(({ count, consumers }) => {
    const nodes = [...document.querySelectorAll('[data-consumer]')]
    return nodes.length === consumers && nodes.every((node) => node.dataset.loading === 'false' && node.dataset.count === String(count))
  }, { count, consumers })
  await waitCount(523)
  assert.deepEqual(await page.evaluate(() => ({
    projects: window.sharedAssetsFixture.projectCalls, pages: window.sharedAssetsFixture.assetCalls,
    subscriptions: window.sharedAssetsFixture.listeners.size,
    shared: window.sharedAssetsFixture.snapshots[0] === window.sharedAssetsFixture.snapshots[1] && window.sharedAssetsFixture.snapshots[1] === window.sharedAssetsFixture.snapshots[2],
  })), { projects: 1, pages: 3, subscriptions: 1, shared: true })
  await page.getByText('One', { exact: true }).click()
  await waitCount(523, 1)
  await page.getByText('Three', { exact: true }).click()
  await waitCount(523)
  assert.equal(await page.evaluate(() => window.sharedAssetsFixture.projectCalls), 1)

  await page.evaluate(() => { window.sharedAssetsFixture.revision = 1 })
  await page.getByText('Refresh 0', { exact: true }).click()
  await waitCount(524)
  assert.equal(await page.evaluate(() => window.sharedAssetsFixture.projectCalls), 2)

  await page.evaluate(() => {
    const fixture = window.sharedAssetsFixture
    fixture.revision = 2
    fixture.pause = true
    fixture.listeners.forEach((callback) => callback({ projectId: 'p' }))
  })
  await page.waitForFunction(() => window.sharedAssetsFixture.release)
  await page.evaluate(() => {
    const fixture = window.sharedAssetsFixture
    fixture.revision = 3
    for (let i = 0; i < 20; i++) fixture.listeners.forEach((callback) => callback({ projectId: 'p' }))
    fixture.release()
  })
  await waitCount(526)
  assert.equal(await page.evaluate(() => window.sharedAssetsFixture.projectCalls), 4)
  assert(await page.evaluate(() => Object.values(window.sharedAssetsFixture.snapshots).every(assets =>
    assets.every(asset => asset.name.startsWith(asset.origin.projectId === 'p' ? 'version-3-' : 'version-1-')))))

  await page.getByText('None', { exact: true }).click()
  await page.waitForFunction(() => window.sharedAssetsFixture.listeners.size === 0)
  await page.getByText('Three', { exact: true }).click()
  await page.waitForFunction(() => window.sharedAssetsFixture.projectCalls === 5)
  await waitCount(526)
  assert.equal(await page.evaluate(() => window.sharedAssetsFixture.listeners.size), 1)
  console.log('PASS: three consumers share one scan, one broadcast listener and identical arrays; remount reuse, shared refresh, in-flight invalidation, burst coalescing and complete cleanup')

  // Exercise the same persistent consumer mounted by GenerationCanvas, alongside
  // node panels that fully unmount on A/B/A selection and empty-canvas clicks.
  await page.goto(`${base}?canvas`)
  await waitCount(520)
  for (let index = 0; index < 6; index++) {
    await page.getByText('Switch node', { exact: true }).click()
    await waitCount(520, 1)
    await page.getByText('None', { exact: true }).click()
    await waitCount(0, 0)
    // Wait longer than the 80ms scan debounce: catching a rescan requires giving
    // it time to fire, not merely checking synchronously after a click.
    await page.waitForTimeout(150)
    await page.getByText('One', { exact: true }).click()
    await waitCount(520, 1)
    await page.waitForTimeout(150)
  }
  assert.deepEqual(await page.evaluate(() => ({ projects: window.sharedAssetsFixture.projectCalls,
    pages: window.sharedAssetsFixture.assetCalls, listeners: window.sharedAssetsFixture.listeners.size })),
  { projects: 0, pages: 2, listeners: 1 })

  // Real updates must still arrive while no node panel is mounted.
  await page.getByText('None', { exact: true }).click()
  await page.evaluate(() => {
    const fixture = window.sharedAssetsFixture
    fixture.revision = 1
    fixture.listeners.forEach((callback) => callback({ projectId: 'p' }))
  })
  await page.waitForFunction(() => window.sharedAssetsFixture.assetCalls === 4)
  await page.getByText('One', { exact: true }).click()
  await waitCount(521, 1)
  assert.equal(await page.evaluate(() => window.sharedAssetsFixture.projectCalls), 0)
  await page.evaluate(() => {
    const fixture = window.sharedAssetsFixture
    fixture.revision = 0
    fixture.listeners.forEach((callback) => callback({ projectId: 'p' }))
  })
  await waitCount(520, 1)
  assert.equal(await page.evaluate(() => window.sharedAssetsFixture.projectCalls), 0)
  await page.getByText('None', { exact: true }).click()
  await page.getByText('Leave canvas', { exact: true }).click()
  await page.waitForFunction(() => window.sharedAssetsFixture.listeners.size === 0)
  console.log('PASS: canvas session survives six A/B switches and six empty-selection gaps with one scan; additions/deletions still refresh; leaving canvas releases the subscription')

  await page.goto(`${base}?canvas&paused`)
  await page.waitForFunction(() => window.sharedAssetsFixture.release)
  await page.getByText('Switch node', { exact: true }).click()
  await page.getByText('None', { exact: true }).click()
  await page.waitForTimeout(150)
  await page.getByText('One', { exact: true }).click()
  await page.evaluate(() => window.sharedAssetsFixture.release())
  await waitCount(520, 1)
  assert.deepEqual(await page.evaluate(() => ({ projects: window.sharedAssetsFixture.projectCalls,
    pages: window.sharedAssetsFixture.assetCalls })), { projects: 0, pages: 2 })
  console.log('PASS: switching nodes during the initial scan neither cancels nor restarts its pages')
})
