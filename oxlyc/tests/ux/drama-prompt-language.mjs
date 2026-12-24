import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { studioControls } from './drama-portrait-studio.mjs'

async function checkSingleBody(scope, name, expected) {
  assert.equal(await scope.getByRole('textbox', { name, exact: true }).inputValue(), expected)
  assert.equal(await scope.locator('textarea').count(), 1)
  assert.equal(await scope.getByRole('button', { name: /负向词|负向提示词/ }).count(), 0)
}

function checkImageRequest(images, expected) {
  assert.deepEqual(images.map(image => image.prompt), [expected])
  assert.equal(images[0].extras?.negative_prompt, undefined)
}

export async function verifySavedCardPrompts({ app, page, lib, defaultDirectory, directSend = false, unedited = false }) {
  const project = 'drama-ui-test'
  const zh = '门厅的窗户半开，夕阳从玻璃上掠过。林岚站在长椅旁，把旧围巾绕在肩上。镜头从侧面拍摄，窗框的阴影落在外套上。'
  const en = 'The hall windows stand half open in the evening light. Lin Lan stands beside the bench with an old scarf around her shoulders. Seen from the side, the window frame casts a shadow across her coat.'
  const prompt = unedited ? '中文：' + zh + '\n负向提示词：水印\nEnglish: ' + en + '\nNegative prompt: lettering' : zh + '\n\n' + en
  const unusedSkill = 'chalk-study', cachedSkill = 'costume-film'
  const cachedZh = '胶片灯光下的灰色围巾，衣料纹理清晰。'
  const cachedEn = 'A grey scarf lit by film lights, with distinct cloth texture.'
  const cachedNegative = '过曝、噪点'
  for (const name of [unusedSkill, cachedSkill]) {
    const directory = path.join(defaultDirectory, name)
    mkdirSync(directory)
    writeFileSync(path.join(directory, 'SKILL.md'), ['---', 'name: ' + name, 'description: 生成窗口验收', '---', '按服装材质写词。'].join('\n'))
  }
  const raw = { meta: { title: '门厅', prompt_profile: { mode: 'external', source: 'cinematic-director', fingerprint: 'fixture-profile' } },
    roles: [{ key: 'lin', name: '林岚', type: '主角' }], scene_index: [{ sc: '01', scname: '门厅' }],
    rows: [{ role_key: 'lin', sc: '01', scname: '门厅', fit: '外套', state: '无', asset: '林岚', scenes: [], props: [] }],
    assets: { 人物资产: [['林岚', '01', prompt]], 场景资产: [], 道具资产: [] } }
  const button = name => lib.getByRole('button', { name, exact: true })
  const fixtureImage = size => page.evaluate(async ({ id, size }) => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = size
    return (await window.oxlycDesktop.dramaAssets.image(id, '门厅成片-' + size + '.png', canvas.toDataURL())).url
  }, { id: project, size })
  const url = await fixtureImage(8)
  await app.evaluate((_, url) => { globalThis.dramaPromptFixture = { url, images: [], writes: [] } }, url)
  // Start from a published analysis. Plain JSON imports do not carry the bound Skill source.
  const { importDramaMasterTable } = await import('../../dist-electron/shared/drama/model.js')
  const library = importDramaMasterTable(raw)
  const seeded = await page.evaluate(async ({ project, raw, library, cachedSkill, cachedZh, cachedEn, cachedNegative, unedited }) => {
    const api = window.oxlycDesktop.dramaAssets
    const inventory = await api.listWritingSkills(project)
    const folder = inventory.entries.find(x => x.name === 'cinematic-director' && x.sourceType === 'folder')
    const cached = inventory.entries.find(x => x.name === cachedSkill)
    await api.setWritingDefault(project, folder.id)
    const source = { raw, promptSource: folder.name, promptSkillId: folder.id, skillId: 'builtin:drama-master-table-1.7.1',
      version: '1.7.1', sha256: '', sourceChecked: true, script: '', html: '' }
    const current = await api.read(project)
    const assetId = library.assets.find(a => a.name === '林岚').id
    const writing = { prompt: '中文：' + cachedZh + '\nEnglish: ' + cachedEn, negativePrompt: cachedNegative,
      promptSkillId: cached.id, profile: { mode: 'external', source: cached.name, fingerprint: 'costume-profile' } }
    const written = await api.write(project, current.revision, { version: 1, generation: {}, layout: {}, library, skillSource: source, imagePromptLanguage: unedited ? 'en' : 'zh',
      preparedImageWritingBySkill: { [assetId]: { [cached.id]: writing } } })
    return { ok: written.ok, projectDefault: folder.id, assetId, cachedId: cached.id, writing }
  }, { project, raw, library, cachedSkill, cachedZh, cachedEn, cachedNegative, unedited })
  assert.equal(seeded.ok, true)
  await page.getByRole('button', { name: '全剧资产库', exact: true }).click()
  await button('查看 林岚').click()
  await button('生成图片').click()
  const plan = lib.getByRole('region', { name: '批量出图计划', exact: true })
  const { source, writer, choose, saved, openSaved } = studioControls(plan)
  await source.getByText('cinematic-director', { exact: true }).waitFor()
  await openSaved()
  const body = saved.getByRole('textbox', { name: '已保存的提示词', exact: true })
  const checkSaved = expected => checkSingleBody(saved, '已保存的提示词', expected)
  const englishBody = unedited ? en + '\nNegative prompt: lettering' : en
  await saved.getByText(/资产卡原文.*cinematic-director/).waitFor()
  await checkSaved(unedited ? englishBody : zh)
  if (unedited) {
    await saved.getByRole('button', { name: '中文原文', exact: true }).click()
    await checkSaved(zh + '\n负向提示词：水印')
  }
  await saved.getByRole('button', { name: '英文原文', exact: true }).click()
  await checkSaved(englishBody)
  // The project writer is inherited on entry. Editing must work without reselecting its card.
  await plan.locator('.node-inline-composer__model').click()
  await lib.locator('.drama-parameter-popovers').getByRole('option', { name: /参数验收单图/ }).click()
  const preview = plan.getByRole('button', { name: '预览提示词', exact: true })
  const generateDirectly = plan.getByRole('button', { name: '用当前提示词生成图片', exact: true })
  assert.ok(await generateDirectly.isEnabled())
  assert.equal(await writer.count(), 0)
  if (unedited) {
    await saved.getByText('本次发送 · 英文', { exact: true }).waitFor()
    await checkSaved(englishBody)
    if (directSend) await generateDirectly.click()
    else {
      await preview.click()
      const review = lib.getByRole('region', { name: '确认生图提示词', exact: true })
      await review.waitFor()
      await checkSingleBody(review, '成品提示词', englishBody)
      assert.deepEqual(await app.evaluate(() => [globalThis.dramaPromptFixture.writes, globalThis.dramaPromptFixture.images]), [[], []])
      await review.getByRole('button', { name: '确认生成 1 项', exact: true }).click()
    }
    await page.waitForFunction(() => document.querySelector('.drama-notice')?.textContent?.includes('本批已出图 1 项'))
    const actual = await app.evaluate(() => globalThis.dramaPromptFixture)
    assert.deepEqual(actual.writes, [])
    checkImageRequest(actual.images, englishBody)
    const { document } = await page.evaluate(project => window.oxlycDesktop.dramaAssets.read(project), project)
    assert.equal(document.library.assets.find(asset => asset.id === seeded.assetId).sourcePrompt, prompt)
    assert.deepEqual(document.preparedImageWritingBySkill[seeded.assetId], { [seeded.cachedId]: seeded.writing })
    console.log('Verified original English card and negative text delivered once, no writer, via ' + (directSend ? 'direct generation.' : 'preview.'))
    return
  }
  const restore = saved.getByRole('button', { name: '恢复原文', exact: true })
  const edited = 'Use a close-up of the scarf with late afternoon light on its worn fabric.\nNegative prompt: No blown highlights or lettering.'
  assert.equal(await body.isEditable(), true)
  await body.fill('old\nNegative prompt: unwanted marks')
  await saved.getByRole('button', { name: '清空已保存的提示词', exact: true }).click()
  await checkSaved('')
  assert.ok(await body.evaluate(node => node === document.activeElement))
  await body.fill(edited)
  assert.ok(await saved.getByRole('button', { name: '复制已保存的提示词', exact: true }).isEnabled())
  assert.ok(await preview.isEnabled())
  assert.ok(await generateDirectly.isEnabled())
  // A one-off direction overrides the current draft without replacing it.
  const sentence = plan.locator('.studio-outfit textarea')
  const sendSentence = plan.getByRole('button', { name: '按原文直接生成', exact: true })
  await sentence.fill('戴着灰围巾的短发女孩')
  assert.ok(await sendSentence.isEnabled())
  assert.equal(await generateDirectly.count(), 0)
  assert.equal(await body.isEditable(), false)
  await sentence.fill('')
  assert.ok(await generateDirectly.isEnabled())
  assert.equal(await body.isEditable(), true)
  await checkSaved(edited)
  await body.fill('')
  assert.equal(await body.inputValue(), '')
  assert.ok(await preview.isDisabled())
  if (await generateDirectly.isVisible()) assert.ok(await generateDirectly.isDisabled())
  await restore.click()
  assert.equal(await body.inputValue(), en)
  assert.ok(await generateDirectly.isEnabled())
  await body.fill(edited)
  await saved.getByRole('button', { name: '中文原文', exact: true }).click()
  await checkSaved(zh)
  const checkEmpty = async () => {
    await choose(unusedSkill)
    await body.waitFor({ state: 'detached' })
    assert.equal(await saved.count(), 0)
    assert.equal(await saved.getByRole('textbox').count(), 0)
    assert.equal(await generateDirectly.count(), 0)
    assert.equal(await plan.getByRole('button', { name: /^复制/ }).count(), 0)
    assert.equal(await saved.getByRole('group', { name: '查看提示词语言版本' }).count(), 0)
  }
  await checkEmpty()
  await choose(cachedSkill)
  await openSaved()
  await body.waitFor()
  assert.ok(await generateDirectly.isEnabled())
  await checkSaved(cachedZh + '\n\nNegative prompt: ' + cachedNegative)
  if (process.argv.includes('--single-sentence')) {
    const phrase = '夕阳里，短发女孩戴着一条米色围巾。'
    await sentence.fill(phrase)
    await sendSentence.click()
    await page.waitForFunction(() => document.querySelector('.drama-notice')?.textContent?.includes('本批已出图 1 项'))
    const actual = await app.evaluate(() => globalThis.dramaPromptFixture)
    assert.deepEqual(actual.writes, [])
    checkImageRequest(actual.images, phrase)
    const { document } = await page.evaluate(project => window.oxlycDesktop.dramaAssets.read(project), project)
    assert.equal(document.library.assets.find(asset => asset.id === seeded.assetId).sourcePrompt, prompt)
    assert.deepEqual(document.preparedImageWritingBySkill[seeded.assetId], { [seeded.cachedId]: seeded.writing })
    // Re-enter the same look from the library after the generation panel has unmounted.
    // Its hand-written direction must outlive the one-off choice of writing Skill.
    const reopen = async expected => {
      await plan.waitFor({ state: 'hidden' })
      await button('关闭全剧资产库').click()
      await lib.waitFor({ state: 'hidden' })
      await page.getByRole('button', { name: '全剧资产库', exact: true }).click()
      await button('查看 林岚').click()
      await button('再生成候选图').click()
      await sentence.waitFor()
      assert.equal(await sentence.inputValue(), expected)
    }
    await reopen(phrase)
    await choose('跟随项目')
    assert.equal(await sentence.inputValue(), phrase)
    await plan.getByRole('button', { name: '用作原型 · 林岚', exact: true }).click()
    assert.equal(await sentence.inputValue(), phrase)
    await sentence.focus()
    const at = phrase.indexOf('米色')
    await sentence.evaluate((field, start) => field.setSelectionRange(start, start + 2), at)
    await sentence.pressSequentially('灰蓝色')
    const revised = phrase.replace('米色', '灰蓝色')
    assert.equal(await sentence.inputValue(), revised)
    await plan.locator('.node-inline-composer__model').click()
    await lib.locator('.drama-parameter-popovers').getByRole('option', { name: /参数验收 Lib Image/ }).click()
    await app.evaluate((_, url) => {
      globalThis.dramaTurnaroundFixture = { urls: [url], requests: [], requestKinds: [] }
    }, await fixtureImage(9))
    await plan.getByRole('button', { name: '按底图修改', exact: true }).click()
    await plan.waitFor({ state: 'hidden' })
    await page.waitForFunction(() => document.querySelector('.drama-notice')?.textContent?.includes('本批已出图 1 项'))
    const editedImage = await app.evaluate(() => globalThis.dramaTurnaroundFixture)
    assert.deepEqual(editedImage.requestKinds, ['image_edit'])
    checkImageRequest(editedImage.requests, revised)
    assert.deepEqual(editedImage.requests[0].extras.referenceImages, [document.generation[seeded.assetId].selected.url])
    assert.deepEqual(await app.evaluate(() => globalThis.dramaPromptFixture.writes), [])
    const latest = await page.evaluate(async id => (await window.oxlycDesktop.dramaAssets.read(id)).document, project)
    assert.equal(latest.library.assets.find(asset => asset.id === seeded.assetId).prompt, prompt)
    assert.deepEqual(latest.preparedImageWritingBySkill[seeded.assetId], { [seeded.cachedId]: seeded.writing })
    assert.deepEqual(Object.values(latest.generation[seeded.assetId].writingByImage).map(row => row.prompt).sort(), [phrase, revised].sort())
    await reopen(revised)
    await plan.locator('.studio-outfit').getByText(/重新选图/).waitFor()
    assert.ok(await plan.locator('[data-direct-generation]').isDisabled())
    await plan.getByRole('button', { name: '用作原型 · 林岚', exact: true }).click()
    assert.equal(await sentence.inputValue(), revised)
    assert.ok(await plan.getByRole('button', { name: '按底图修改', exact: true }).isEnabled())
    console.log('Verified editing the previous direction after reopening, exact regeneration, independent image receipts and unchanged Skill and asset.')
    return
  }
  await saved.getByRole('button', { name: '英文原文', exact: true }).click()
  await checkSaved(cachedEn + '\n\nNegative prompt: ' + cachedNegative)
  await body.fill(cachedEn)
  await checkSaved(cachedEn)
  await restore.click()
  await checkSaved(cachedEn + '\n\nNegative prompt: ' + cachedNegative)
  await checkEmpty()
  await choose('直接使用资产卡现有提示词')
  const direct = plan.locator('.drama-saved-prompts')
  await direct.getByRole('button', { name: '中文原文', exact: true }).click()
  await checkSingleBody(direct, '已保存的提示词', zh)
  assert.equal(await plan.getByRole('textbox', { name: '成品提示词', exact: true }).count(), 0)
  await direct.getByText('本次发送 · 中文', { exact: true }).waitFor()
  assert.ok(await generateDirectly.isEnabled())
  await direct.getByRole('button', { name: '英文原文', exact: true }).click()
  await checkSingleBody(direct, '已保存的提示词', en)
  await choose('跟随项目')
  await source.getByText('cinematic-director', { exact: true }).waitFor()
  await openSaved()
  await saved.getByRole('button', { name: '英文原文', exact: true }).click()
  await checkSaved(edited)
  assert.deepEqual(await app.evaluate(() => [globalThis.dramaPromptFixture.writes, globalThis.dramaPromptFixture.images]), [[], []])
  assert.equal(await page.evaluate(project => window.oxlycDesktop.dramaAssets.getWritingDefault(project), project), seeded.projectDefault)
  if (directSend) {
    assert.ok(await generateDirectly.isEnabled())
    await generateDirectly.click()
  } else {
    await preview.click()
    const review = lib.getByRole('region', { name: '确认生图提示词', exact: true })
    await review.getByRole('button', { name: '确认生成 1 项', exact: true }).waitFor()
    await checkSingleBody(review, '成品提示词', edited)
    assert.deepEqual(await app.evaluate(() => [globalThis.dramaPromptFixture.writes, globalThis.dramaPromptFixture.images]), [[], []])
    await review.getByRole('button', { name: '确认生成 1 项', exact: true }).click()
  }
  await page.waitForFunction(() => document.querySelector('.drama-notice')?.textContent?.includes('本批已出图 1 项'))
  const submitted = await app.evaluate(() => globalThis.dramaPromptFixture)
  assert.deepEqual(submitted.writes, [])
  checkImageRequest(submitted.images, edited)
  const doc = await page.evaluate(async project => (await window.oxlycDesktop.dramaAssets.read(project)).document, project)
  const original = doc.library.assets.find(asset => asset.id === seeded.assetId)
  assert.equal(doc.imagePromptLanguage, 'zh')
  assert.equal(original.prompt, prompt)
  assert.equal(original.sourcePrompt, prompt)
  assert.deepEqual(doc.preparedImageWritingBySkill[seeded.assetId], { [seeded.cachedId]: seeded.writing })
  const receipts = Object.values(doc.generation[seeded.assetId].writingByImage)
  assert.equal(receipts.length, 1)
  assert.equal(receipts[0].prompt, edited)
  assert.equal(receipts[0].negativePrompt, undefined)
  console.log('Verified inherited bilingual prompt edits, empty/restore controls, and exact delivery without a writing request via ' +
    (directSend ? 'direct generation.' : 'confirmed preview.'))
}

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
  const useCard = () => studioControls(plan).choose('直接使用资产卡现有提示词')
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
  await plan.getByText('本次发送 · 中文', { exact: true }).filter({ visible: true }).first().waitFor()
  const version = plan.locator('.drama-saved-prompts')
  await checkSingleBody(version, '已保存的提示词', sceneZh)
  await version.getByRole('button', { name: '英文原文', exact: true }).click()
  await checkSingleBody(version, '已保存的提示词', sceneEn)
  await version.getByRole('button', { name: '中文原文', exact: true }).click()
  await checkSingleBody(version, '已保存的提示词', sceneZh)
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
  await plan.getByRole('radio', { name: '直接使用资产卡现有提示词', exact: true }).click()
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
