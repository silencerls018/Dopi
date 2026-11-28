import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'

export async function verifyBatchReferences({ app, page, lib, exampleJson, root, temp }) {
  await page.setViewportSize({ width: 1440, height: 970 })
  await page.evaluate(() => {
    const html = document.documentElement
    html.dataset.theme = 'light'
    html.dataset.oxlycColorScheme = 'light'
    html.setAttribute('data-mantine-color-scheme', 'light')
    html.style.colorScheme = 'light'
  })
  await lib.getByRole('button', { name: '导入已有工作稿', exact: true }).click()
  await lib.locator('.drama-file input').setInputFiles(exampleJson)
  await lib.getByRole('button', { name: '铺入资产库', exact: true }).click()

  const baseName = '林岚01'
  const lookName = '林岚04'
  const openCard = async name => {
    await lib.getByRole('searchbox', { name: '搜索资产', exact: true }).fill(name)
    await lib.getByRole('button', { name: '查看 ' + name, exact: true }).click()
  }
  const closeInspector = lib.getByRole('button', { name: '关闭资产详情' })
  await openCard(baseName)
  await lib.getByRole('button', { name: '添加候选图', exact: true }).click()
  await lib.getByLabel('上传本地文件', { exact: true }).setInputFiles(path.join(root, 'resources/onboarding-demo/robot.jpg'))
  await lib.locator('.inspector-history button[aria-pressed]').first().click()
  const original = lib.locator('.inspector-selected')
  await original.waitFor()
  const baseUrl = await original.getAttribute('src')
  await closeInspector.click()

  const plan = lib.getByRole('region', { name: '批量出图计划', exact: true })
  const inspect = async name => {
    if (await closeInspector.isVisible()) await closeInspector.click()
    await openCard(name)
    await lib.getByRole('button', { name: '生成图片', exact: true }).click()
    return plan.getByRole('group', { name: '角色原型 · ' + name, exact: true })
  }
  const refImage = card => card.getByRole('img', { name: /当前原型图/ }).first()
  const readSource = async card => {
    const img = refImage(card)
    await img.waitFor()
    await img.evaluate(el => el.decode())
    return img.getAttribute('src')
  }
  const requests = () => app.evaluate(() => globalThis.dramaTurnaroundFixture.requests)
  await app.evaluate((_, url) => { globalThis.dramaTurnaroundFixture = { urls: [url], requests: [] } }, baseUrl)

  // A standalone character can start with another approved image from this library.
  const standalone = await inspect('周叔')
  assert.equal(await refImage(standalone).count(), 0)
  await standalone.getByRole('button', { name: '从项目定稿中选择', exact: true }).click()
  await plan.screenshot({ path: path.join(temp, 'batch-reference-project-picker.png') })
  await plan.getByRole('button', { name: '使用定稿图 · ' + baseName, exact: true }).click()
  assert.equal(await readSource(standalone), baseUrl)
  await plan.getByRole('button', { name: '关闭', exact: true }).click()
  assert.equal((await requests()).length, 0)
  await inspect('周叔')
  assert.equal(await refImage(standalone).count(), 0)
  await plan.getByRole('button', { name: '关闭', exact: true }).click()

  const card = await inspect(lookName)
  assert.equal(await readSource(card), baseUrl)
  const upload = card.getByLabel('上传角色原型图 · ' + lookName, { exact: true })
  await upload.setInputFiles({ name: '林岚 · 原型照.jpg', mimeType: 'image/jpeg',
    buffer: readFileSync(path.join(root, 'resources/onboarding-demo/kid.jpg')) })
  await page.waitForFunction(old => [...document.querySelectorAll('img[alt*="当前原型图"]')].some(img => img.getAttribute('src') !== old), baseUrl)
  const uploaded = await readSource(card)
  assert.notEqual(uploaded, baseUrl)
  const outfit = '日常便装'
  await plan.getByRole('radio', { name: 'cinematic-director', exact: true }).click()
  await card.getByRole('textbox', { name: '本次服装要求 · ' + lookName, exact: true }).fill(outfit)
  await plan.getByRole('radio', { name: '跟随项目', exact: true }).click()
  await plan.locator('.node-inline-composer__model').click()
  await lib.locator('.drama-parameter-popovers').getByRole('option', { name: /参数验收 Lib Image/ }).click()

  const previewButton = plan.getByRole('button', { name: '预览提示词', exact: true })
  for (const [label, width, height] of [['wide', 1440, 970], ['compact', 740, 700]]) {
    await page.setViewportSize({ width, height })
    await plan.evaluate(element => {
      const body = element.querySelector('.drama-batch-body')
      body.scrollTop = 0
    })
    const layout = await plan.evaluate(element => {
      const body = element.querySelector('.drama-batch-body')
      return { fits: body.scrollWidth <= body.clientWidth + 1, width: element.getBoundingClientRect().width }
    })
    assert.ok(layout.fits && layout.width <= width, label + ' layout overflows')
    assert.ok(await previewButton.evaluate(button => {
      const r = button.getBoundingClientRect()
      return button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
    }), label + ' primary action is obscured')
    await plan.screenshot({ path: path.join(temp, 'batch-reference-' + label + '.png') })
  }
  assert.ok(await plan.getByRole('radio', { name: '跟随项目', exact: true }).isChecked())
  const writer = plan.getByRole('region', { name: '选择本次写词方式' })
  const defaultSkill = await (await app.firstWindow()).evaluate(async () => {
    const inventory = await window.oxlycDesktop.dramaAssets.listWritingSkills('drama-ui-test')
    return inventory.entries.find(entry => entry.id === inventory.projectDefault)?.name
  })
  assert.ok(defaultSkill, 'the project-following case requires an installed default writing skill')
  await writer.waitFor({ state: 'visible' })
  await plan.getByRole('radio', { name: 'cinematic-director', exact: true }).click()
  await writer.waitFor()
  await plan.getByRole('radio', { name: '直接使用资产卡现有提示词', exact: true }).click()
  await writer.waitFor({ state: 'detached' })
  await previewButton.click()
  const review = lib.getByRole('region', { name: '确认生图提示词', exact: true })
  assert.equal(await readSource(review.getByRole('group', { name: lookName + ' · 本次参考图', exact: true })), uploaded)
  const checked = await review.getByLabel('成品提示词', { exact: true }).inputValue()
  assert.ok(await review.getByText('写词来源 · 本次服装要求', { exact: true }).isVisible())
  assert.ok(checked.includes(outfit), 'The outfit change appears in the exact text to be submitted')
  assert.deepEqual(await requests(), [])
  await review.getByRole('button', { name: '返回调整', exact: true }).click()
  assert.equal(await readSource(card), uploaded)
  await card.getByRole('button', { name: '从项目定稿中选择', exact: true }).click()
  await card.getByRole('button', { name: '使用定稿图 · ' + baseName, exact: true }).click()
  // Changing only the reference must preserve the exact direct prompt reviewed above.
  const directPrompt = plan.getByRole('radio', { name: '直接使用资产卡现有提示词', exact: true })
  assert.ok(await directPrompt.isChecked())
  await previewButton.click()
  assert.equal(await readSource(review.getByRole('group', { name: lookName + ' · 本次参考图', exact: true })), baseUrl)
  assert.equal(await review.getByLabel('成品提示词', { exact: true }).inputValue(), checked)
  await review.getByRole('button', { name: '确认生成 1 项', exact: true }).click()
  await page.waitForFunction(() => document.querySelector('.drama-notice')?.textContent?.includes('本批已出图 1 项'))
  const [request, ...rest] = await requests()
  assert.ok(request && !rest.length)
  assert.equal(request.kind, 'image_edit')
  assert.deepEqual(request.extras.referenceImages, [baseUrl])
  assert.equal(request.prompt, checked)
  if (await closeInspector.isVisible()) await closeInspector.click()
  await openCard(baseName)
  assert.equal(await original.getAttribute('src'), baseUrl)
  await lib.getByRole('button', { name: '再生成候选图', exact: true }).click()
  await plan.getByRole('group', { name: '同角色定稿', exact: true })
    .getByRole('button', { name: '用作原型 · ' + baseName, exact: true }).click()
  const baseCard = plan.getByRole('group', { name: '角色原型 · ' + baseName, exact: true })
  assert.equal(await readSource(baseCard), baseUrl)
  const skill = plan.getByRole('radio', { name: 'cinematic-director', exact: true })
  await skill.click()
  const selectedWriter = writer.getByRole('group', { name: '文本模型 API' }).getByRole('button', { name: /验收连接 B/ })
  await selectedWriter.click()
  await baseCard.getByRole('textbox', { name: '本次服装要求 · ' + baseName, exact: true }).fill(outfit)
  assert.ok(await skill.isChecked())
  assert.equal(await selectedWriter.getAttribute('aria-pressed'), 'true')
  await plan.locator('.node-inline-composer__model').click()
  await lib.locator('.drama-parameter-popovers').getByRole('option', { name: /参数验收 Lib Image/ }).click()
  // Capture all requests from the direct action, including any unintended writer call.
  await app.evaluate((_, url) => { globalThis.dramaTurnaroundFixture = { urls: [url], requests: [], requestKinds: [] } }, baseUrl)
  await plan.getByRole('button', { name: '按原文直接生成', exact: true }).click()
  await page.waitForFunction(name => {
    const message = document.querySelector('.drama-notice')?.textContent || ''
    return message.includes(name) && message.includes('本批已出图 1 项')
  }, baseName)
  assert.equal(await review.count(), 0)
  const direct = await app.evaluate(() => globalThis.dramaTurnaroundFixture)
  assert.deepEqual(direct.requestKinds, ['image_edit'])
  assert.equal(direct.requests.length, 1)
  assert.deepEqual(direct.requests[0].extras.referenceImages, [baseUrl])
  assert.equal(direct.requests[0].prompt, '日常便装')

  if (await closeInspector.isVisible()) await closeInspector.click()
  await openCard(lookName)
  await lib.getByRole('button', { name: /^(?:再生成候选图|生成图片)$/u }).click()
  const useAsset = plan.getByRole('radio', { name: '直接使用资产卡现有提示词', exact: true })
  await useAsset.click()
  const prompt = card.getByRole('textbox', { name: '本次生图提示词 · ' + lookName, exact: true })
  const originalPrompt = await prompt.inputValue()
  assert.ok(originalPrompt.trim().length > 0)
  await plan.locator('.node-inline-composer__model').click()
  await lib.locator('.drama-parameter-popovers').getByRole('option', { name: /参数验收 Lib Image/ }).click()
  await previewButton.click()
  assert.equal(await review.getByLabel('成品提示词', { exact: true }).inputValue(), originalPrompt)
  await review.getByRole('button', { name: '返回调整', exact: true }).click()
  await prompt.press('Control+a')
  await prompt.press('Backspace')
  assert.equal(await prompt.inputValue(), '')
  assert.ok(await previewButton.isDisabled())
  await card.getByRole('button', { name: '恢复原文', exact: true }).click()
  assert.equal(await prompt.inputValue(), originalPrompt)
  await prompt.press('Control+End')
  await prompt.press('Enter')
  await prompt.pressSequentially('Blue coat.')
  const edited = originalPrompt + '\nBlue coat.'
  await plan.getByRole('radio', { name: 'cinematic-director', exact: true }).click()
  await useAsset.click()
  assert.equal(await prompt.inputValue(), edited)
  await prompt.focus()
  await card.screenshot({ path: path.join(temp, 'editable-asset-prompt.png') })
  await previewButton.click()
  assert.equal(await review.getByLabel('成品提示词', { exact: true }).inputValue(), edited)
  await review.getByRole('button', { name: '返回调整', exact: true }).click()
  assert.equal(await prompt.inputValue(), edited)
  await app.evaluate((_, url) => { globalThis.dramaTurnaroundFixture = { urls: [url], requests: [], requestKinds: [] } }, baseUrl)
  await plan.getByRole('button', { name: '按原文直接生成', exact: true }).click()
  await plan.waitFor({ state: 'detached' })
  const sent = await requests()
  assert.equal(sent.length, 1)
  assert.equal(sent[0].prompt, edited)

  // A scene uses its imported text on the first screen and submits only an image request.
  if (await closeInspector.isVisible()) await closeInspector.click()
  await openCard('候车室')
  await lib.getByRole('button', { name: '生成图片', exact: true }).click()
  await useAsset.click()
  const scenePrompt = plan.getByRole('textbox', { name: '成品提示词', exact: true })
  const storedScene = JSON.parse(readFileSync(exampleJson, 'utf8')).assets.场景资产[0][2]
  assert.equal(await scenePrompt.inputValue(), storedScene)
  await plan.locator('.node-inline-composer__model').click()
  await lib.locator('.drama-parameter-popovers').getByRole('option', { name: /参数验收单图/ }).click()
  const generateScene = plan.getByRole('button', { name: '用当前提示词生成图片', exact: true })
  await scenePrompt.fill('')
  assert.ok(await generateScene.isDisabled())
  await plan.getByRole('button', { name: '恢复原文', exact: true }).click()
  assert.equal(await scenePrompt.inputValue(), storedScene)
  const sceneEdit = '凌晨的候车室，木椅上留着一张折起的报纸。'
  await scenePrompt.fill(sceneEdit)
  await app.evaluate((_, url) => { globalThis.dramaPromptFixture = { url, images: [], writes: [] }; globalThis.dramaTurnaroundFixture.requestKinds = [] }, baseUrl)
  await generateScene.click()
  await plan.waitFor({ state: 'detached' })
  const result = await app.evaluate(() => ({ kinds: globalThis.dramaTurnaroundFixture.requestKinds, images: globalThis.dramaPromptFixture.images }))
  assert.deepEqual(result.kinds, ['text_to_image'])
  assert.equal(result.images[0].prompt, sceneEdit)
  await openCard('候车室')
  await lib.getByRole('button', { name: '编辑用词', exact: true }).click()
  assert.equal(await lib.getByLabel('生成提示词', { exact: true }).inputValue(), storedScene)
  console.log('Verified typing, clearing, restoring, switching sources and submitting the edited asset prompt. Evidence:', temp)
}
