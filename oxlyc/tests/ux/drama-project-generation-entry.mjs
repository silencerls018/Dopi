import assert from 'node:assert/strict'

export async function verifyProjectGenerationEntry(app, page, library, raw, pageErrors) {
  const fixture = await page.evaluate(async ({ library, raw }) => {
    const project = 'drama-ui-test'
    const api = window.oxlycDesktop.dramaAssets
    const image = await api.image(project, '定稿.png', document.createElement('canvas').toDataURL())
    const ready = library.assets.find(asset => asset.category === 'character')
    const generation = { [ready.id]: { status: 'ready', selected: image, history: [image] } }
    // An imported script can retain a writing Skill from another machine.
    const skillSource = { skillId: 'builtin:drama-master-table-1.7.1', version: '1.7.1', sha256: '',
      promptSource: '旧写词目录', promptSkillId: 'writing-dir:' + '0'.repeat(64), raw, script: '', html: '', sourceChecked: true }
    const before = await api.read(project)
    const saved = await api.write(project, before.revision, { version: 1, layout: {}, library, generation, skillSource })
    return { ok: saved.ok, url: image.url, generation }
  }, { library, raw })
  assert.equal(fixture.ok, true)
  await app.evaluate((_, url) => { globalThis.dramaPromptFixture = { url, images: [], writes: [] } }, fixture.url)
  const created = app.waitForEvent('window')
  await page.getByRole('button', { name: '全剧资产库', exact: true }).click()
  const child = await created
  child.on('pageerror', error => pageErrors.push(error.message))
  const lib = child.locator('dialog.drama-workspace')
  await lib.getByRole('button', { name: '生成全剧缺失素材', exact: true }).click()
  const plan = lib.getByRole('region', { name: '批量出图计划' })
  await plan.getByText('已跳过 1 项定稿素材。').waitFor()
  const source = plan.getByLabel('本批提示词来源')
  await child.waitForFunction(el => el.selectedOptions[0].text === '直接使用资产卡现有提示词', await source.elementHandle())
  await source.selectOption({ label: '按项目写词设置生成提示词' })
  await plan.getByText(/项目写词 Skill 不可用/).waitFor()
  const next = plan.getByRole('button', { name: '核对生成清单' })
  assert.equal(await next.isEnabled(), false)
  await source.selectOption({ label: '直接使用资产卡现有提示词' })
  await plan.locator('.node-inline-composer__model').click()
  await lib.getByRole('option', { name: /参数验收单图/ }).click()
  await next.click()
  const confirm = lib.getByRole('button', { name: '确认生成 2 项', exact: true })
  await confirm.waitFor()
  assert.deepEqual(await app.evaluate(() => globalThis.dramaPromptFixture.images), [])
  await confirm.click()
  await child.locator('.drama-notice').filter({ hasText: '本批已出图 2 项' }).waitFor()
  const result = await app.evaluate(() => globalThis.dramaPromptFixture)
  assert.deepEqual(result.writes, [])
  assert.deepEqual(result.images.map(image => image.prompt).sort(),
    library.assets.filter(asset => asset.category !== 'character').map(asset => asset.prompt).sort())
  const { document } = await page.evaluate(() => window.oxlycDesktop.dramaAssets.read('drama-ui-test'))
  const [readyId] = Object.keys(fixture.generation)
  assert.deepEqual(document.generation[readyId], fixture.generation[readyId])
  assert.equal(Object.values(document.generation).filter(record => record.selected).length, 3)
  await lib.getByText('全剧素材已定稿', { exact: true }).waitFor({ timeout: 8000 })
  assert.equal(await lib.getByRole('button', { name: '生成全剧缺失素材', exact: true }).count(), 0)
  assert.deepEqual(pageErrors, [])
  console.log('Verified project-wide generation in the native library with imported card prompts and an unavailable writing Skill.')
}
