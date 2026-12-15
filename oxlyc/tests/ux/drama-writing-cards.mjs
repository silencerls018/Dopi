import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { zipSync } from 'fflate'

export async function verifyWritingCards({ app, page, lib, temp, sample, root }) {
  const uploads = path.join(temp, '写词素材')
  mkdirSync(uploads)
  const markdown = name => Buffer.from('---\nname: ' + name + '\ndescription: 用独立的光线与材质提示绘制角色。\n---\n保留角色造型。')
  const names = ['portrait-light', 'DOPI 视频节点提示词模板 v3.1 运镜', 'film-grain', 'midjourney-prompt-2.0']
  const sources = names.map((name, i) => path.join(uploads, name + ['', '.md', '.zip', '.skill'][i]))
  mkdirSync(sources[0])
  writeFileSync(path.join(sources[0], 'SKILL.md'), markdown(names[0]))
  writeFileSync(sources[1], markdown(names[1]))
  for (const i of [2, 3]) writeFileSync(sources[i], zipSync({ 'style/SKILL.md': markdown(names[i]) }))

  await page.setViewportSize({ width: 1440, height: 1050 })
  await page.evaluate(async () => {
    const html = document.documentElement
    html.dataset.theme = 'light'
    html.dataset.oxlycColorScheme = 'light'
    html.setAttribute('data-mantine-color-scheme', 'light')
    html.style.colorScheme = 'light'
    await window.oxlycDesktop.roleProfiles.saveSettings('drama-ui-test', 'director', {
      apiMode: 'custom', customApiType: 'openai-compatible', customApiBaseUrl: 'http://127.0.0.1:9/v1',
      customApiModel: 'project-writer', customApiKey: 'local-fixture-only',
    })
    const catalog = window.oxlycDesktop.modelCatalog
    catalog.upsertVendor({ key: 'test-without-key', name: '未填写密钥的测试连接', authType: 'bearer', baseUrlHint: 'https://example.invalid/v1', enabled: true })
    catalog.upsertModel({ vendorKey: 'test-without-key', modelKey: 'unconfigured-writer', labelZh: '未配置测试模型', kind: 'text', enabled: true })
    catalog.upsertVendor({ key: 'test-local-writer', name: '本地免密连接', authType: 'none', baseUrlHint: 'http://127.0.0.1:11434/v1', enabled: true })
    catalog.upsertModel({ vendorKey: 'test-local-writer', modelKey: 'local-writer', labelZh: '本地写作模型', kind: 'text', enabled: true })
    catalog.upsertModel({ vendorKey: 'drama-fixture-a', modelKey: 'extra-long-text-model-configuration-label',
      labelZh: '适用于复杂镜头和画面细节的超长名称写作模型', kind: 'text', enabled: true })
  })
  await page.getByRole('button', { name: '全剧资产库', exact: true }).click()
  await lib.getByRole('button', { name: '导入已有工作稿', exact: true }).click()
  await lib.locator('.drama-file input').setInputFiles({
    name: 'sample.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(sample)),
  })
  await lib.getByRole('button', { name: '铺入资产库', exact: true }).click()
  await lib.getByRole('button', { name: '生成全剧缺失素材', exact: true }).waitFor()
  const review = lib.getByRole('region', { name: '批量写提示词', exact: true })
  const { readDramaLibraryLink } = createRequire(import.meta.url)(path.join(root, 'dist-electron/shared/dramaAnalysisTool.js'))
  for (const [name, prompt] of [['车票', '纸票右下角磨损，朱红色戳印'], ['候车室', '斑驳的候车室墙面，暖色顶灯']]) {
    const receipt = await app.evaluate(async (_, { name, prompt }) => {
      const id = 'drama-ui-test'
      const job = await globalThis.rewriteExistingAssets(id, { action: 'read', promptSkill: '' })
      const asset = job.available.find(item => item.name === name)
      return globalThis.rewriteExistingAssets(id, { action: 'submit', promptSkill: '', version: job.version, changes: [{ id: asset.id, prompt }] })
    }, { name, prompt })
    const href = /^\[.+\]\((.+)\)$/u.exec(receipt.libraryLink)[1]
    const detail = readDramaLibraryLink(href, 'drama-ui-test')
    await page.evaluate(detail => window.dispatchEvent(new CustomEvent('oxlyc:open-drama-assets', { detail })), detail)
    await review.getByRole('checkbox', { name: '采纳 ' + name, exact: true }).waitFor()
  }
  await review.getByRole('button', { name: '关闭', exact: true }).click()
  const plan = lib.getByRole('region', { name: '批量出图计划' })
  const heading = name => plan.getByRole('heading', { name, level: 2, exact: true })
  await lib.getByRole('button', { name: '生成全剧缺失素材', exact: true }).click()
  await heading('生成全剧缺失素材').waitFor()
  const pendingCount = count => plan.getByRole('heading', { name: `待生成 ${count} 项`, exact: true })
  await pendingCount(3).waitFor()
  assert.deepEqual(await plan.locator('.drama-batch-counts dd').allTextContents(), ['1 个角色 · 1 套', '1', '1'])
  assert.equal(await plan.getByLabel(/^上传角色原型图/).count(), 0)
  assert.equal(await plan.getByRole('group', { name: '本批生图写词 Skill' }).count(), 0)
  await plan.screenshot({ path: path.join(temp, 'project-missing-overview.png') })
  await plan.getByText('选择资产（3 项）', { exact: true }).click()
  await plan.getByRole('button', { name: '清空', exact: true }).click()
  await pendingCount(0).waitFor()
  assert.ok(await plan.getByRole('button', { name: '核对生成清单', exact: true }).isDisabled())
  await plan.getByRole('checkbox', { name: '车票', exact: true }).check()
  await pendingCount(1).waitFor()
  await plan.getByRole('checkbox', { name: '候车室', exact: true }).check()
  await pendingCount(2).waitFor()
  await plan.getByRole('button', { name: '更多设置', exact: true }).click()
  await plan.getByRole('group', { name: '本批生图写词 Skill', exact: true }).waitFor()
  await plan.getByRole('button', { name: '返回批量概览', exact: true }).click()
  await pendingCount(2).waitFor()
  await plan.locator('.node-inline-composer__model').click()
  await lib.locator('.drama-parameter-popovers').getByRole('option', { name: /参数验收单图/ }).click()
  const url = await page.evaluate(async bytes => (await window.oxlycDesktop.dramaAssets.image(
    'drama-ui-test', '概览测试.png', Uint8Array.from(bytes).buffer)).url,
    Array.from(readFileSync(path.join(root, 'resources/window-icons/drama-library.png'))))
  await app.evaluate((_, url) => { globalThis.dramaPromptFixture = { url, images: [], writes: [] } }, url)
  await plan.getByRole('button', { name: '核对生成清单', exact: true }).click()
  const manifest = lib.getByRole('region', { name: '核对生成清单', exact: true })
  await manifest.locator('.drama-project-scope').getByText('车票', { exact: true }).waitFor()
  await manifest.locator('.drama-project-scope').getByText('候车室', { exact: true }).waitFor()
  assert.match(await manifest.innerText(), /本次生成 2 项 · 每项 1 张 · 预计 2 张/)
  assert.deepEqual(await app.evaluate(() => globalThis.dramaPromptFixture.images), [])
  assert.deepEqual(await app.evaluate(() => globalThis.dramaPromptFixture.writes), [])
  await manifest.getByRole('button', { name: '确认生成 2 项' }).click()
  await page.waitForFunction(() => document.querySelector('.drama-notice')?.textContent.includes('本批已出图 2 项'))
  const delivered = await app.evaluate(() => globalThis.dramaPromptFixture)
  assert.equal(delivered.writes.length, 0)
  assert.deepEqual(delivered.images.map(item => item.prompt).sort(), ['夜间的候车室', '缺角车票'].sort())
  await lib.getByRole('button', { name: '生成全剧缺失素材', exact: true }).click()
  await pendingCount(1).waitFor()
  await plan.getByText('已跳过 2 项定稿素材。', { exact: true }).waitFor()
  await plan.getByRole('button', { name: '关闭', exact: true }).click()
  await lib.getByRole('button', { name: /^查看 林岚/ }).click()
  const groupName = '赛场工作人员与媒体群像（裁判·队医·救护人员·记者·解说员·观众）'
  await lib.getByLabel('资产名称', { exact: true }).fill(groupName)
  await lib.getByRole('button', { name: '保存修改', exact: true }).click()
  await lib.getByRole('button', { name: '保存修改', exact: true }).waitFor({ state: 'hidden' })
  await lib.getByRole('button', { name: '生成图片', exact: true }).click()
  const title = heading(groupName)
  await title.waitFor()
  await page.setViewportSize({ width: 400, height: 700 })
  await page.waitForFunction(el => {
    const span = el.querySelector('span')
    const range = document.createRange()
    range.selectNodeContents(span)
    const lines = Array.from(range.getClientRects())
    const bounds = el.getBoundingClientRect()
    return lines.length > 1 && lines.every(line => line.top >= bounds.top - 1 && line.right <= bounds.right + 1 && line.bottom <= bounds.bottom + 1)
  }, await title.elementHandle())
  await page.setViewportSize({ width: 1440, height: 1050 })
  await plan.screenshot({ path: path.join(temp, 'asset-name-heading.png') })
  await plan.getByLabel(/^上传角色原型图/).setInputFiles(path.join(root, 'resources/onboarding-demo/kid.jpg'))
  await plan.getByRole('img', { name: /当前原型图/ }).waitFor()
  const skills = plan.getByRole('group', { name: '本批生图写词 Skill', exact: true })
  const radio = name => skills.getByRole('radio', { name, exact: true })
  const follows = radio('跟随项目')
  const direct = radio('直接使用资产卡现有提示词')
  const rule = radio('使用总表默认规则')
  const writer = plan.getByRole('region', { name: '选择本次写词方式' })
  await follows.waitFor()
  assert.equal(await follows.isChecked(), true)
  const projectSkill = await page.evaluate(() => window.oxlycDesktop.dramaAssets.getWritingDefault('drama-ui-test'))
  const setDefault = id => page.evaluate(async value => {
    await window.oxlycDesktop.dramaAssets.setWritingDefault('drama-ui-test', value)
    window.dispatchEvent(new Event('oxlyc-drama-writing-skills-changed'))
  }, id)
  await setDefault('')
  await skills.locator('[data-selected]').getByRole('radio', { name: '使用总表默认规则', exact: true }).waitFor()
  await writer.waitFor()
  await rule.click()
  await writer.waitFor()
  assert.equal(await follows.isChecked(), false)
  await direct.click()
  await writer.waitFor({ state: 'detached' })
  await setDefault(projectSkill)
  await follows.click()
  await skills.locator('[data-selected]').getByRole('radio', { name: 'cinematic-director', exact: true }).waitFor()
  await skills.screenshot({ path: path.join(temp, 'writing-source-picker.png') })
  await radio('cinematic-director').click()
  assert.equal(await follows.isChecked(), false)
  assert.equal(await radio('cinematic-director').isChecked(), true)
  for (const [i, file] of sources.entries()) {
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
    }, file)
    await skills.getByRole('button', { name: i === 0 ? '添加 Skill 文件夹' : '添加 Skill 文件', exact: true }).click()
    await radio(names[i]).waitFor()
    assert.equal(await radio(names[i]).isChecked(), true)
  }
  const choices = skills.locator('.writing-skill-choices')
  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: 600 })
    assert.ok(await choices.evaluate(list => list.scrollHeight > list.clientHeight), 'The fixture must overflow the skill list')
    const clipped = await choices.locator('.writing-skill-identity > *').evaluateAll(labels => labels.filter(label => {
      const text = label.getBoundingClientRect()
      const card = label.closest('.writing-skill-row').getBoundingClientRect()
      return text.top < card.top - 1 || text.bottom > card.bottom + 1 || text.left < card.left - 1 || text.right > card.right + 1
    }).map(label => label.textContent))
    assert.deepEqual(clipped, [], `Skill titles and sources must fit their cards at ${width}px`)
  }
  await page.setViewportSize({ width: 1440, height: 1050 })
  await radio(names[0]).click()
  assert.equal(await radio(names[0]).isChecked(), true)

  const agents = writer.getByRole('group', { name: '写词智能体' })
  const codex = agents.getByRole('button', { name: /Codex/i })
  const hermes = agents.getByRole('button', { name: /Hermes/i })
  await hermes.click()
  const hermesModels = writer.getByRole('group', { name: 'Hermes 使用的文本模型' })
  await hermesModels.getByRole('button', { name: /验收连接 B/ }).click()
  assert.equal(await hermesModels.getByRole('button', { name: /unconfigured-writer|未配置测试模型/ }).count(), 0)
  await codex.click()
  const model = writer.getByRole('group', { name: '本次智能体模型' }).getByRole('button', { name: 'codex fixture' })
  await model.click()
  assert.equal(await codex.getAttribute('aria-pressed'), 'true')
  assert.equal(await model.getAttribute('aria-pressed'), 'true')
  const { NATIVE_CANVAS_AGENTS } = createRequire(import.meta.url)('../../dist-electron/shared/nativeCanvas.js')
  assert.equal(await agents.getByRole('button').count(), NATIVE_CANVAS_AGENTS.length + 1) // includes Hermes
  assert.equal(await writer.getByRole('combobox').count(), 0)
  const api = writer.getByRole('group', { name: '文本模型 API' }).getByRole('button', { name: /验收连接 B/ })
  await api.click()
  assert.equal(await api.getAttribute('aria-pressed'), 'true')
  assert.equal(await codex.getAttribute('aria-pressed'), 'false')
  const privateApi = writer.getByRole('group', { name: '文本模型 API' }).getByRole('button', { name: /project-writer/ })
  await privateApi.click()
  assert.equal(await privateApi.getAttribute('aria-pressed'), 'true')
  assert.equal(await writer.getByRole('button', { name: /unconfigured-writer|未配置测试模型/ }).count(), 0)
  const remove = skills.getByRole('button', { name: '删除 ' + names[0], exact: true })
  const snapshot = await radio(names[0]).evaluate(async element => {
    const id = element.closest('[data-skill-id]').dataset.skillId
    return window.oxlycDesktop.dramaAssets.bindWritingSkill('drama-ui-test', id)
  })
  await remove.click()
  const confirmation = skills.getByRole('group', { name: '确认删除 ' + names[0], exact: true })
  await confirmation.getByRole('button', { name: '取消', exact: true }).click()
  assert.equal(await radio(names[0]).isChecked(), true)
  await remove.click()
  await confirmation.getByRole('button', { name: '确认删除', exact: true }).click()
  await radio(names[0]).waitFor({ state: 'detached' })
  assert.ok(existsSync(path.join(sources[0], 'SKILL.md')), 'The original import must survive removal')
  const stillReadable = await page.evaluate(id => window.oxlycDesktop.dramaAssets.readWritingSkillFile('drama-ui-test', id, 'SKILL.md'), snapshot.id)
  assert.match(stillReadable.text, /保留角色造型/)
  for (const name of names.slice(1)) assert.equal(await radio(name).count(), 1)
  await radio('film-grain').click()
  await codex.click()
  await model.waitFor()
  const apiList = writer.getByRole('group', { name: '文本模型 API' })
  await apiList.getByRole('button', { name: /本地免密连接/ }).waitFor()
  await apiList.evaluate(el => { el.scrollTop = 0 })
  assert.ok(await apiList.getByRole('button').evaluateAll(buttons => buttons.every(button => {
    const text = button.querySelector('span')
    if (!text) return false
    const label = text.getBoundingClientRect(), box = button.getBoundingClientRect()
    return label.top >= box.top - 1 && label.bottom <= box.bottom + 1
  })), 'Model labels must fit within their own clickable card')
  await plan.evaluate(el => { el.querySelector('.drama-batch-body').scrollTop = 0 })
  await plan.screenshot({ path: path.join(temp, 'writing-cards.png') })
  await skills.screenshot({ path: path.join(temp, 'writing-skill-list.png') })
  await writer.screenshot({ path: path.join(temp, 'writing-model-list.png') })
  await page.setViewportSize({ width: 730, height: 700 })
  assert.ok(await plan.evaluate(el => {
    const body = el.querySelector('.drama-batch-body')
    return body.scrollWidth <= body.clientWidth + 1
  }), 'Narrow cards overflow the sheet')
  await page.evaluate(async () => {
    const api = window.oxlycDesktop
    api.modelCatalog.clearVendorApiKey('drama-fixture-a')
    api.modelCatalog.clearVendorApiKey('drama-fixture-b')
    api.modelCatalog.deleteVendor('test-local-writer')
    await api.roleProfiles.saveSettings('drama-ui-test', 'director', { apiMode: 'custom', customApiKey: '' })
    window.dispatchEvent(new Event('oxlyc-model-catalog-changed'))
  })
  await writer.getByRole('button', { name: '刷新连接' }).click()
  await apiList.waitFor({ state: 'hidden' })
  assert.equal(await writer.getByRole('heading', { name: '文本模型 API' }).count(), 0)
  assert.equal(await agents.getByRole('button').count(), NATIVE_CANVAS_AGENTS.length + 1)
  await hermes.click()
  await hermesModels.waitFor({ state: 'hidden' })
  console.log('Verified single-click choices, four import types, cancellation and removal. Screenshots:', temp)
}
