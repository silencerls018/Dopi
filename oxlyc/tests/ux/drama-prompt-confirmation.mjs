import assert from 'node:assert/strict'
import path from 'node:path'

// Called by the isolated Electron main process. The catalog, prompt preparation,
// plan, UI and result persistence use the same paths as a real project.
export function fixtureWritingPreview(payload) {
  const fixture = globalThis.dramaPromptFixture
  if (!fixture) return
  const { kind, prompt } = payload.request
  if (kind === 'text_to_image') {
    fixture.images.push({ vendor: payload.vendor, prompt, extras: payload.request.extras })
    if (fixture.failImage) return { id: 'prompt-preview-failure', kind, status: 'failed', error: '测试图片任务失败', assets: [], raw: {} }
    return { id: 'prompt-preview-image', kind, status: 'succeeded', assets: [{ type: 'image', url: fixture.url }], raw: {} }
  }
  if (kind !== 'chat') return
  const cards = JSON.parse(prompt.trim().split('\n').at(-1))
  if (cards.length !== 1) throw Error('Each writing request must belong to one asset')
  const reference = '使用青色圆点表达材质'
  const read = prompt.includes(reference)
  if (!prompt.includes('references/ink.md') || prompt.includes('UNRELATED-ARCHIVE-FIXTURE')) throw Error('Incorrect Skill entry or eagerly loaded unrelated reference')
  fixture.writes.push({ vendor: payload.vendor, prompt, cards: cards.map(card => card.id), read })
  if (!read) return { id: 'prompt-preview-read', kind, status: 'succeeded', assets: [],
    raw: { choices: [{ message: { content: JSON.stringify({ readSkillFile: 'references/ink.md' }) } }] } }
  const assets = cards.map(card => ({
    id: card.id, prompt: card.displayName === '车票'
      ? '\n  车票 · 铜版纸上的青色圆点。\n\n  留白覆盖画面一半。\n' : card.displayName + ' · 铜版纸上的青色圆点。',
    ...(card.displayName === '车票' && { negativePrompt: card.displayName + ' · 避免镜面高光。' }),
  }))
  const [asset] = assets
  // Exercise a plain-text writer and a legacy writer that announced its Skill read before delivery.
  const content = asset.negativePrompt ? '我先读取参考文件。\n' + JSON.stringify({ assets }) : asset.prompt
  return { id: 'prompt-preview-writing', kind, status: 'succeeded', assets: [],
    raw: { choices: [{ message: { content } }] } }
}

export async function verifyWritingConfirmation({ app, page, lib, url, temp }) {
  await app.evaluate((_, url) => { globalThis.dramaPromptFixture = { url, images: [], writes: [] } }, url)
  const received = () => app.evaluate(() => globalThis.dramaPromptFixture)
  const plan = lib.getByRole('region', { name: '批量出图计划', exact: true })
  const preview = lib.getByRole('region', { name: '提示词预览', exact: true })
  const review = lib.getByRole('region', { name: '确认生图提示词', exact: true })
  const planPrompt = plan.locator('.drama-batch-plan').getByRole('textbox', { name: '成品提示词', exact: true })
  const field = preview.getByRole('textbox', { name: '成品提示词', exact: true })
  const restore = preview.getByRole('button', { name: '恢复原文', exact: true })
  const confirm = review.getByRole('button', { name: /^确认生成 \d+ 项$/u })
  const previewButton = plan.getByRole('button', { name: '预览提示词', exact: true })
  const selectTestImageModel = async () => {
    await plan.locator('.node-inline-composer__model').click()
    await lib.locator('.drama-parameter-popovers').getByRole('option', { name: /参数验收单图/ }).click()
  }
  const startPreview = async () => {
    await plan.getByRole('radio', { name: 'print-process', exact: true }).click()
    const writer = plan.getByRole('group', { name: '文本模型 API' })
    if (await writer.count()) await writer.getByRole('button', { name: /验收连接 B/ }).click()
    await selectTestImageModel()
    await previewButton.click()
    await preview.waitFor()
  }
  const checkedText = async name => {
    const positive = await preview.getByRole('textbox', { name: '成品提示词', exact: true }).inputValue()
    assert.equal(positive, name === '车票' ? '\n  车票 · 铜版纸上的青色圆点。\n\n  留白覆盖画面一半。\n' : name + ' · 铜版纸上的青色圆点。')
    const negativeField = preview.getByRole('textbox', { name: '负向提示词', exact: true })
    if (name === '候车室') {
      assert.equal(await negativeField.count(), 0)
      return { positive }
    }
    const negative = await negativeField.inputValue()
    assert.equal(negative, name + ' · 避免镜面高光。')
    return { positive, negative }
  }

  await startPreview()
  const select = preview.getByRole('combobox', { name: /查看资产/ })
  const names = await select.getByRole('option').allTextContents()
  assert.deepEqual(names.sort(), ['候车室', '车票'].sort())
  for (const name of names) {
    await select.selectOption({ label: name })
    await checkedText(name)
  }
  await select.selectOption({ label: '车票' })
  await field.fill('   ')
  assert.equal(await confirm.isDisabled(), true)
  await select.selectOption({ label: '候车室' })
  assert.equal(await confirm.isDisabled(), true)
  await checkedText('候车室')
  await select.selectOption({ label: '车票' })
  const editedTicket = '浅青印刷的硬纸车票。\n左下角缺了一小块。'
  await field.fill(editedTicket)
  assert.equal(await confirm.isEnabled(), true)
  await preview.getByText(editedTicket.length + ' 字符', { exact: true }).waitFor()
  await review.getByRole('button', { name: '关闭', exact: true }).click()
  await lib.getByRole('button', { name: '查看写词预览', exact: true }).click()
  await select.selectOption({ label: '车票' })
  assert.equal(await field.inputValue(), editedTicket)
  await review.screenshot({ path: path.join(temp, 'edited-writing-review.png') })
  await restore.click()
  await checkedText('车票')
  assert.equal((await received()).images.length, 0)
  await lib.getByRole('button', { name: '返回调整', exact: true }).click()
  await preview.waitFor({ state: 'hidden' })
  await plan.getByRole('button', { name: '关闭', exact: true }).click()
  assert.equal((await received()).images.length, 0)

  await lib.getByRole('button', { name: '查看 车票', exact: true }).click()
  await lib.getByRole('button', { name: '生成图片', exact: true }).click()
  const callsBeforeDirect = (await received()).writes.length
  await plan.waitFor()
  assert.equal(await planPrompt.count(), 0, 'Opening a fresh plan without selecting a Skill leaves the prompt area empty')
  await plan.getByRole('radio', { name: '直接使用资产卡现有提示词', exact: true }).click()
  assert.equal(await planPrompt.inputValue(), '缺角车票')
  await selectTestImageModel()
  await previewButton.click()
  await preview.waitFor()
  assert.equal(await preview.getByRole('textbox', { name: '成品提示词', exact: true }).inputValue(), '缺角车票')
  assert.equal((await received()).writes.length, callsBeforeDirect)
  const directPrompt = '一张折角的蓝色纸质车票，背景留白。'
  const directUrl = await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 12
    canvas.height = 8
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#4a8aba'
    ctx.fillRect(0, 0, 12, 8)
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
    return (await window.oxlycDesktop.dramaAssets.image('drama-ui-test', 'blue-ticket.png', await blob.arrayBuffer())).url
  })
  await app.evaluate((_, directUrl) => { globalThis.dramaPromptFixture.url = directUrl }, directUrl)
  await field.fill(directPrompt)
  await confirm.click()
  await page.waitForFunction(() => document.querySelector('.drama-notice')?.textContent?.includes('本批已出图 1 项'))
  const direct = await received()
  assert.equal(direct.images.length, 1)
  assert.equal(direct.images[0].prompt, directPrompt)
  assert.equal(direct.writes.length, callsBeforeDirect)
  const savedTicket = () => page.evaluate(async () => {
    const { document } = await window.oxlycDesktop.dramaAssets.read('drama-ui-test')
    const ticket = document.library.assets.find(asset => asset.name === '车票')
    return { prompt: ticket.prompt, receipts: Object.values(document.generation[ticket.id].writingByImage) }
  })
  assert.equal((await savedTicket()).prompt, '缺角车票')
  const inspectTicket = lib.getByRole('button', { name: '查看 车票', exact: true })
  const regenerateTicket = lib.getByRole('button', { name: '再生成候选图', exact: true })
  await app.evaluate((_, url) => { globalThis.dramaPromptFixture.url = url }, url)
  await inspectTicket.click()
  await regenerateTicket.click()
  await startPreview()
  const { positive, negative } = await checkedText('车票')
  const revised = positive + ' 保留两行排版。'
  await field.fill(revised)
  const before = await received()
  assert.equal(before.images.length, direct.images.length)
  assert.deepEqual(before.writes.map(request => request.read), [false, true, false, true])
  assert.equal(before.writes.length, callsBeforeDirect, 'Reopening the same asset and model reuses its saved writing')
  for (const request of before.writes) {
    assert.equal(request.vendor, 'drama-fixture-b')
    assert.ok(request.prompt.includes('drama-flat-image'))
  }
  await lib.getByRole('button', { name: '确认生成 1 项', exact: true }).click()
  await page.waitForFunction(() => document.querySelector('.drama-notice')?.textContent?.includes('本批已出图 1 项'))
  const after = await received()
  assert.equal(after.writes.length, before.writes.length)
  assert.equal(after.images.length, before.images.length + 1)
  assert.equal(after.images.at(-1).vendor, 'drama-fixture-a')
  assert.equal(after.images.at(-1).prompt, revised + '\n\nNegative prompt: ' + negative)
  const saved = await savedTicket()
  assert.equal(saved.prompt, '缺角车票')
  assert.ok(saved.receipts.some(row => row.prompt === directPrompt))
  assert.ok(saved.receipts.some(row => row.prompt === revised && !row.inputHash))
  await inspectTicket.click()
  await regenerateTicket.click()
  await plan.waitFor()
  assert.equal(await planPrompt.count(), 0, 'Reopening the plan leaves the saved prompts hidden until selecting a Skill')
  const printProcess = plan.getByRole('radio', { name: 'print-process', exact: true })
  await printProcess.click()
  assert.equal(await planPrompt.inputValue(), positive, 'Selecting the original Skill restores its saved prompt')
  await plan.getByRole('radio', { name: 'cinematic-director', description: 'Skill · 文件夹', exact: true }).click()
  assert.equal(await planPrompt.count(), 0, 'Selecting an unused Skill does not restore another Skill’s prompt')
  await printProcess.click()
  assert.equal(await planPrompt.inputValue(), positive, 'Switching back restores only the original Skill’s prompt')
  await selectTestImageModel()
  await previewButton.click()
  await review.waitFor()
  await checkedText('车票')
  assert.equal((await received()).writes.length, after.writes.length)
  assert.equal((await received()).images.length, after.images.length)
  await review.getByRole('button', { name: '返回调整', exact: true }).click()
  await plan.getByRole('button', { name: '关闭', exact: true }).click()
  const close = lib.getByRole('button', { name: '关闭资产详情' })
  if (await close.isVisible()) await close.click()
  await app.evaluate(() => { globalThis.dramaPromptFixture.failImage = true })
  const inspectScene = lib.getByRole('button', { name: '查看 候车室', exact: true })
  await inspectScene.click()
  await lib.getByRole('button', { name: '生成图片', exact: true }).click()
  await startPreview()
  const sceneWriting = await checkedText('候车室')
  await lib.getByRole('button', { name: '确认生成 1 项', exact: true }).click()
  await page.waitForFunction(() => document.querySelector('.drama-notice')?.textContent?.includes('失败 1 项'))
  if (!await close.isVisible()) await inspectScene.click()
  const savedRun = lib.getByRole('region', { name: '本次任务提示词', exact: true })
  assert.equal(await savedRun.getByRole('textbox', { name: '成品提示词', exact: true }).inputValue(), sceneWriting.positive)
  assert.equal(await savedRun.getByRole('textbox', { name: '成品提示词', exact: true }).isEditable(), false)
  assert.equal(await savedRun.getByRole('textbox', { name: '负向提示词', exact: true }).count(), 0)
  assert.equal((await received()).images.at(-1).prompt, sceneWriting.positive)
  await close.click()
  await app.evaluate(() => { globalThis.dramaPromptFixture.failImage = false })
  await lib.getByRole('button', { name: '查看 车票', exact: true }).click()
  const ticket = lib.locator('.drama-image-choice').first()
  await ticket.locator('summary').first().click()
  await ticket.getByRole('button', { name: '编辑提示词' }).click()
  const editor = page.getByRole('dialog', { name: /^编辑提示词 · / })
  await editor.getByRole('textbox', { name: '正向提示词' }).fill('旧车票上印有蓝色编号')
  await editor.getByRole('textbox', { name: /负向提示词/ }).fill('避免红字')
  await editor.getByRole('button', { name: '保存提示词' }).click()
  await editor.waitFor({ state: 'hidden' })
  const prior = await received()
  await ticket.getByRole('button', { name: '用此词生成' }).click()
  await plan.locator('.node-inline-composer__model').click()
  await lib.locator('.drama-parameter-popovers').getByRole('option', { name: /参数验收单图/ }).click()
  await previewButton.click()
  await preview.waitFor()
  assert.equal(await preview.getByLabel('成品提示词', { exact: true }).inputValue(), '旧车票上印有蓝色编号')
  assert.equal(await preview.getByLabel('负向提示词', { exact: true }).inputValue(), '避免红字')
  assert.equal((await received()).images.length, prior.images.length)
  await app.evaluate(() => { globalThis.dramaPromptFixture.saveTimeout = true })
  await lib.getByRole('button', { name: '确认生成 1 项' }).click()
  const notice = lib.locator('.drama-notice').filter({ hasText: '1 项待找回' })
  await notice.waitFor()
  assert.doesNotMatch(await notice.innerText(), /失败|oxlyc:|60000ms/)
  await lib.getByRole('button', { name: '查看 车票', exact: true }).click()
  const inspector = lib.getByLabel('资产详情', { exact: true })
  const recover = inspector.getByRole('button', { name: '找回任务结果' })
  const warning = inspector.getByText(/已收到本次任务的图片结果，下载图片超时/)
  assert.match(await inspector.locator('.inspector-image-status').innerText(), /已存 \d+ 张 · 本次待保存/)
  await recover.click()
  await warning.waitFor()
  assert.equal(await warning.count(), 1)
  assert.doesNotMatch(await inspector.innerText(), /Error invoking remote method|60000ms/)
  assert.equal(await inspector.locator('.inspector-error').count(), 0)
  await app.evaluate(() => { globalThis.dramaPromptFixture.saveTimeout = false })
  await recover.click()
  await inspector.locator('.inspector-image-status[data-status="ready"]').waitFor()
  assert.equal(await warning.count(), 0)
  await close.click()
  assert.equal((await received()).images.length, prior.images.length + 1)
  assert.equal((await received()).images.at(-1).prompt, '旧车票上印有蓝色编号\n\nNegative prompt: 避免红字')
  assert.equal((await received()).writes.length, prior.writes.length)
  await app.evaluate(() => { delete globalThis.dramaPromptFixture })
  console.log('Verified separate text and image models, Skill-specific saved prompts, preview cancellation, exact submit text and failed-run prompt inspection.')
}
