import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

const reference = 'oxlyc-local://asset/fixture/05A/images/actor.png'
const video = {
  id: 'shot', kind: 'video', title: 'N13', status: 'idle', position: { x: 0, y: 0 },
  prompt: '[素材引用]\n@[asset:' + encodeURIComponent(reference) + ']\n[正文]\n镜头向前，沿河前进。',
  meta: {
    modelKey: 'seedance-2.0-standard', modelVendor: 'sixhome', vendor: 'sixhome',
    archetype: { id: 'sixhome-video', modeId: 'reference' }, inlineComposerWidth: 760,
    aspect_ratio: '16:9', resolution: '720p', duration: 4,
  },
}
const scenario = {
  projectId: 'fixture', nodeId: video.id,
  canvas: { id: 'scene', name: '05A', snapshot: { nodes: [video], edges: [], groups: [] } },
}

await withProductionFixture('tests/ux/inline-video-generate.fixture.tsx', 'video-model-switch', async (page, { base }) => {
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === base + '/scenario.json') return route.fulfill({ json: scenario })
    if (url.startsWith(base + '/')) return route.continue()
    return route.abort()
  })
  const summary = page.locator('[data-inline-summary]')
  const panel = page.locator('[data-generation-parameter-panel]')
  const picker = page.getByRole('button', { name: '模型', exact: true })
  const generate = page.locator('[data-inline-generate]')
  const notices = page.locator('.oxlyc-notice__text')

  async function setSource(duration, ratio) {
    await page.goto(base)
    await summary.click()
    for (const name of [String(duration), '1080p', ratio]) await panel.getByRole('button', { name, exact: true }).click()
    await page.keyboard.press('Escape')
    assert.equal(await summary.innerText(), ratio + ' · 1080p · ' + duration + 's · 1个')
  }

  async function chooseModel(name) {
    await picker.click()
    await page.getByRole('option').filter({ hasText: name }).click()
    await picker.filter({ hasText: name }).waitFor()
    assert.deepEqual(await page.evaluate(() => window.audit), { grants: [], runs: [] })
    return summary.innerText()
  }

  async function verifySubmit(modelKey, duration, resolution, ratio) {
    await generate.click()
    await page.waitForFunction(() => window.audit.runs.length === 1, null, { timeout: 12000 })
    const { grants, runs } = await page.evaluate(() => window.audit)
    assert.deepEqual(grants, [{ nodeIds: [video.id] }])
    const { vendor, request: { extras } } = runs[0]
    assert.equal(vendor, 'sixhome')
    assert.equal(extras.modelKey, modelKey)
    assert.equal(extras.archetypeInput.model, modelKey)
    assert.deepEqual(extras.archetypeInput.reference_image_urls, [reference])
    assert.equal(extras.duration, duration)
    assert.equal(extras.resolution, resolution)
    assert.equal(extras.aspect_ratio, ratio)
    assert.ok(!('pendingAspectRatio' in extras), 'An unsupported ratio must stay local')
  }

  // Both models support this exact combination. The node must not silently fall back to 4s / 720p.
  await setSource(8, '9:16')
  assert.equal(await chooseModel('Veo 3.1'), '9:16 · 1080p · 8s · 1个')
  assert.equal(await notices.count(), 0, 'Compatible changes should be silent')
  await verifySubmit('veo-3.1', 8, '1080p', '9:16')

  // Veo supports neither 10s nor 1:1. Keep 1080p and report both adjustments in one notice.
  await setSource(10, '1:1')
  assert.equal(await chooseModel('Veo 3.1'), '16:9 · 1080p · 8s · 1个')
  const notice = await notices.filter({ hasText: '已调整时长' }).innerText()
  assert.match(notice, /时长 10 秒 → 8 秒/)
  assert.match(notice, /画面比例 1:1 → 16:9/)
  assert.doesNotMatch(notice, /分辨率/)
  await verifySubmit('veo-3.1', 8, '1080p', '16:9')

  // A second switch before generating restores the manual ratio and only lowers the unsupported quality.
  await setSource(10, '1:1')
  await chooseModel('Veo 3.1')
  assert.equal(await chooseModel('Seedance 2.5'), '1:1 · 720p · 8s · 1个')
  await notices.filter({ hasText: /已调整分辨率 1080p → 720p/i }).waitFor()
  await verifySubmit('seedance-2.5', 8, '720p', '1:1')

  // Title-linked nodes re-evaluate the original timing when switching back to a capable model.
  video.title = '镜头 03（10秒）'
  Object.assign(video.meta, { videoDurationFromTitle: true, duration: 10 })
  await page.goto(base)
  assert.equal(await summary.innerText(), '16:9 · 720p · 10s · 1个')
  assert.equal(await chooseModel('Veo 3.1'), '16:9 · 720p · 8s · 1个')
  assert.equal(await chooseModel('Seedance 2.5'), '16:9 · 720p · 10s · 1个')
  await verifySubmit('seedance-2.5', 10, '720p', '16:9')
  console.log('PASS video model switching preserves compatible values and references, reports adjustments and submits the displayed settings')
})
