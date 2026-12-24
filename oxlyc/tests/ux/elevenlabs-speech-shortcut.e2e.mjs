import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/elevenlabs-canvas.fixture.tsx', 'elevenlabs-speech-shortcut', async (page, { base, output }) => {
  page.setDefaultTimeout(10000)
  await page.setViewportSize({ width: 520, height: 900 })
  await page.goto(base)
  await page.waitForFunction(() => !!window.elevenCanvas)
  await page.evaluate(async () => {
    const { canvas } = window.elevenCanvas
    const catalog = window.oxlycDesktop.modelCatalog
    const rows = await catalog.listModels()
    const stem = rows.find(row => row.meta.elevenLabs.capability === 'stems')
    for (const row of rows) {
      const spec = row.meta.elevenLabs
      row.enabled = ['music', 'stems'].includes(spec.capability)
      if (spec.capability === 'speech') spec.voices.push({ id: 'robot-voice', name: '测试机甲', category: 'cloned' })
    }
    window.enables = []
    catalog.listModels = async p => structuredClone(rows.filter(r => p?.enabled === undefined || r.enabled === p.enabled))
    catalog.setModelsEnabledAsync = async changes => {
      window.enables.push(...changes)
      for (const c of changes) rows.find(row => row.modelKey === c.modelKey).enabled = c.enabled
      return changes
    }
    window.elevenCanvas.music()
    const node = canvas.getState().nodes[0]
    canvas.getState().restoreSnapshot({ nodes: [{ ...node, meta: { ...node.meta, modelKey: stem.modelKey, elevenLabs: stem.meta.elevenLabs } }], edges: [], groups: [] })
  })
  const entry = page.getByText('用已有音色配音', { exact: true })
  const picker = page.getByRole('combobox', { name: '配音音色', exact: true })
  const card = page.locator('.generation-canvas-v2-node__composer-card--audio')
  await entry.click()
  const enable = page.getByRole('button', { name: '启用所选模型并切换到配音', exact: true })
  await enable.waitFor()
  assert.equal(await page.getByRole('combobox', { name: '配音模型', exact: true }).inputValue(), 'eleven_v4')
  assert.deepEqual(await page.evaluate(() => window.enables), [])
  assert.equal(await card.evaluate(el => el.scrollWidth > el.clientWidth + 1), false)
  await card.screenshot({ path: path.join(output, 'enable-speech.png') })
  await enable.click()
  await picker.waitFor()
  assert.deepEqual(await page.evaluate(() => window.enables), [{ vendorKey: 'elevenlabs', modelKey: 'eleven_v4', enabled: true }])
  await picker.selectOption('robot-voice')
  await page.locator('[contenteditable=true]').fill('系统已启动。')
  await page.waitForFunction(() => window.elevenCanvas.canvas.getState().nodes[0].prompt === '系统已启动。')
  assert.equal((await page.evaluate(() => window.elevenCanvas.request())).extras.voice_id, 'robot-voice')
  assert.equal(await card.evaluate(el => el.scrollWidth > el.clientWidth + 1), false)
  await card.screenshot({ path: path.join(output, 'chosen-voice.png') })
  await page.evaluate(() => window.elevenCanvas.music())
  await entry.click()
  await page.getByRole('button', { name: '切换到配音', exact: true }).click()
  await picker.waitFor()
  assert.deepEqual(await page.evaluate(() => [window.enables.length, window.elevenCanvas.audit.clones.length, window.elevenCanvas.audit.runs.length]), [1, 0, 0])
  await page.evaluate(() => window.elevenCanvas.advanced(4))
  await page.getByRole('region', { name: '音乐分轨说明' }).waitFor()
  assert.equal(await entry.count(), 0)
  console.log('PASS: disabled speech discovery, explicit enable once, voice selection, narrow layout, music switch, connected stems protected, no clone or synthesis')
})
