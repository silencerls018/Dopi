import assert from 'node:assert/strict'

// Keep actual project persistence and renderer-to-main submission. Only the image provider is stubbed.
export async function verifyPromptLanguage({ app, page, lib }) {
  const project = 'drama-ui-test'
  const sceneZh = '夜间的候车室，出口标牌写着“EXIT”。'
  const sceneEn = 'A waiting room at night with a sign reading “EXIT”.'
  const ticketZh = '褪色的纸质车票，右下角有一道折痕。'
  const ticketEn = 'A faded paper ticket with a crease in its lower right corner.'
  const lampText = '老式站台灯，灯座刻着 MODEL 80。'
  const sceneRaw = sceneZh + ' English: ' + sceneEn
  const ticketPair = '中文：' + ticketZh + '\nEnglish: ' + ticketEn
  const ticketDraft = ticketPair + '\nEnglish: A second, conflicting ticket draft.'
  const raw = { meta: { title: '夜间候车室' }, roles: [], rows: [],
    scene_index: [{ sc: '01', scname: '夜间候车室', scenes: ['候车室'], props: ['车票', '站台灯'] }],
    assets: { 人物资产: [], 场景资产: [['候车室', '01', sceneRaw]],
      道具资产: [['车票', '01', ticketDraft], ['站台灯', '01', lampText]] } }
  const open = () => page.getByRole('button', { name: '全剧资产库', exact: true }).click()
  const button = name => lib.getByRole('button', { name, exact: true })
  const read = () => page.evaluate(async id => (await window.oxlycDesktop.dramaAssets.read(id)).document, project)
  const requests = () => app.evaluate(() => globalThis.dramaPromptFixture.images.map(r => r.prompt))
  const plan = lib.getByRole('region', { name: '批量出图计划', exact: true })
  const chooseModel = async () => {
    await plan.locator('.node-inline-composer__model').click()
    await lib.locator('.drama-parameter-popovers').getByRole('option', { name: /参数验收单图/ }).click()
  }
  const useCard = () => plan.getByRole('radio', { name: '直接使用资产卡现有提示词', exact: true }).click()
  const url = await page.evaluate(async id => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 8
    return (await window.oxlycDesktop.dramaAssets.image(id, '候车室.png', canvas.toDataURL())).url
  }, project)
  await app.evaluate((_, url) => { globalThis.dramaPromptFixture = { url, images: [], writes: [], failImage: true } }, url)
  await open()
  await button('导入已有工作稿').click()
  await lib.locator('.drama-file input').setInputFiles({ name: '双语工作稿.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(raw)) })
  const picker = lib.getByLabel('项目生图语言', { exact: true })
  await lib.getByText(/已识别 1 张双语资产卡/).waitFor()
  await lib.getByText('1 张卡的中英文段落需要核对', { exact: true }).waitFor()
  assert.equal(await picker.inputValue(), 'en')
  await picker.selectOption('zh')
  await button('铺入资产库').click()
  await button('查看 车票').click()
  await button('生成图片').click()
  await useCard()
  await chooseModel()
  await plan.getByText(/「车票」提示词的中英文版本边界不清/).first().waitFor()
  assert.ok(await button('用当前提示词生成图片').isDisabled())
  assert.deepEqual(await requests(), [])
  await plan.getByRole('button', { name: '关闭', exact: true }).click()
  if (!await button('修订原文').isVisible()) await button('查看 车票').click()
  await button('修订原文').click()
  await lib.getByRole('textbox', { name: '生成提示词', exact: true }).fill(ticketPair)
  await button('保存修改').click()
  await button('保存修改').waitFor({ state: 'hidden' })
  await button('关闭资产详情').click()
  await button('查看 候车室').click()
  await button('中文原文').click()
  assert.equal(await lib.getByLabel('所选版本正文').innerText(), sceneZh)
  await button('英文原文').click()
  assert.equal(await lib.getByLabel('所选版本正文').innerText(), sceneEn)
  await button('生成图片').click()
  await useCard()
  await chooseModel()
  await plan.getByText('本次发送 · 中文', { exact: true }).first().waitFor()
  await button('用当前提示词生成图片').click()
  await button('重试失败项（1）').waitFor()
  assert.deepEqual(await requests(), [sceneZh])
  let saved = await read()
  assert.equal(saved.imagePromptLanguage, 'zh')
  const id = saved.library.assets.find(a => a.name === '候车室').id
  assert.equal(saved.generation[id].runWriting.prompt, sceneZh)
  assert.equal(saved.library.assets.find(a => a.id === id).prompt, sceneRaw)

  await lib.locator('summary').filter({ hasText: '资产库管理' }).click()
  await button('项目写词设置').click()
  await picker.selectOption('en')
  await button('保存项目默认').click()
  await page.reload()
  await open()
  saved = await read()
  assert.equal(saved.imagePromptLanguage, 'en')
  assert.equal(saved.generation[id].runWriting.prompt, sceneZh)
  await app.evaluate(() => { globalThis.dramaPromptFixture.failImage = false })
  await button('重试失败项（1）').click()
  await useCard()
  await chooseModel()
  await button('预览提示词').click()
  const review = lib.getByRole('region', { name: '确认生图提示词', exact: true })
  await review.getByText('本次发送 · 英文', { exact: true }).waitFor()
  assert.equal(await review.getByLabel('成品提示词', { exact: true }).inputValue(), sceneEn)
  await review.getByRole('button', { name: '确认生成 1 项', exact: true }).click()
  await page.waitForFunction(() => document.querySelector('.drama-notice')?.textContent?.includes('本批已出图 1 项'))
  assert.deepEqual(await requests(), [sceneZh, sceneEn])
  saved = await read()
  assert.equal(Object.values(saved.generation[id].writingByImage)[0].prompt, sceneEn)
  assert.equal(saved.library.assets.find(a => a.name === '车票').sourcePrompt, ticketDraft)

  await button('生成全剧缺失素材').click()
  await chooseModel()
  await button('核对生成清单').click()
  const batch = lib.getByRole('region', { name: '核对生成清单', exact: true })
  await batch.getByRole('button', { name: '确认生成 2 项', exact: true }).click()
  await page.waitForFunction(() => document.querySelector('.drama-notice')?.textContent?.includes('本批已出图 2 项'))
  assert.deepEqual((await requests()).slice(2).sort(), [ticketEn, lampText].sort())
  console.log('Verified import, ambiguous-card correction, original text, project preference after reload, and exact single, retry and batch provider prompts.')
}
