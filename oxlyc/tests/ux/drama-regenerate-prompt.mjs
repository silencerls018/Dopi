import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import path from 'node:path'
import { studioControls } from './drama-portrait-studio.mjs'
import { dragAcrossText } from './drama-breakdown-progress.mjs'

// Serialized into the isolated test main. Capture every task before dispatch.
export function installRegenerationFixture(ipcMain) {
  const state = globalThis.regenerationFixture = { requests: [], writers: [], urls: [] }
  const register = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = (channel, handler) => {
    if (['oxlyc:native-canvas:start', 'oxlyc:agents:chatV2:start', 'oxlyc:drama-assets:write-with-api',
      'oxlyc:drama-assets:run-api'].includes(channel)) {
      return register(channel, () => {
        state.writers.push(channel)
        throw Error('Direct image generation must skip the writer')
      })
    }
    if (channel !== 'oxlyc:tasks:run') return register(channel, handler)
    return register(channel, (_, payload) => {
      const { kind, prompt, extras } = payload.request
      state.requests.push({ kind, prompt, references: extras?.referenceImages ?? [] })
      if (extras?.negative_prompt !== undefined) throw Error('Unexpected hidden negative prompt')
      const url = state.urls.shift()
      if (!['text_to_image', 'image_edit'].includes(kind) || !url || !payload.vendor.startsWith('drama-fixture-')) throw Error('Unexpected image task')
      return { id: 'regenerate-' + state.requests.length, kind, status: 'succeeded', assets: [{ type: 'image', url }], raw: {} }
    })
  }
}

const projectId = 'drama-ui-test'
const original = 'Overcast daylight, a man in a brown coat.\nHis gaze rests on the covered object.'
const negative = 'No logos, no lettering.'
const entirePrompt = original + '\n\nNegative prompt: ' + negative

async function seed(page) {
  const { importDramaMasterTable } = createRequire(import.meta.url)('../../dist-electron/shared/drama/model.js')
  const roles = [
    { key: 'LIN', name: '林安', type: '主角' },
    { key: 'HE', name: '何宁', type: '配角' },
    { key: 'ADRIAN', name: '阿德里安·惠特莫尔', type: '配角' },
  ]
  const library = importDramaMasterTable({
    meta: { title: '重新生成验收' }, roles, scene_index: [{ sc: '1-1', scname: '广场' }],
    assets: { 人物资产: roles.map(role => [role.name, '1-1', '']), 道具资产: [], 场景资产: [] },
    rows: roles.map(role => ({ role_key: role.key, asset: role.name, sc: '1-1', scname: '广场',
      fit: '风衣', state: '无', scenes: [], props: [] })),
  }, undefined, true)
  const [first, second, pending] = roles.map(role => library.assets.find(a => a.canonicalName === role.name))
  for (const asset of [first, second]) {
    assert.equal(asset.dependencies.length, 0)
    asset.prompt = asset.sourcePrompt = ''
  }
  const images = await page.evaluate(async ({ projectId, library, first, second, pending, original, negative }) => {
    const api = window.oxlycDesktop.dramaAssets
    const { entries } = await api.listWritingSkills(projectId)
    const skill = entries.find(entry => entry.name === 'cinematic-director' && entry.sourceType === 'folder')
    await api.setWritingDefault(projectId, skill.id)
    const picture = document.createElement('canvas')
    picture.width = picture.height = 32
    const ctx = picture.getContext('2d')
    const draw = color => {
      ctx.fillStyle = color
      ctx.fillRect(0, 0, 32, 32)
      return picture.toDataURL()
    }
    const image = color => api.image(projectId, color + '.png', draw(color))
    const selected = await image('brown')
    const candidate = await image('yellow')
    const imported = await image('navy')
    // The picture outlived its original writing Skill. The current project default
    // has its own saved prompt, which must never be mistaken for that picture's.
    const writing = { prompt: original, negativePrompt: negative, promptSkillId: 'retired-portrait-skill',
      profile: { mode: 'external', source: 'portrait-archive', fingerprint: 'portrait-test' } }
    const generation = {
      [first]: { status: 'ready', selected, history: [candidate, selected],
        writingByImage: { [selected.mediaKey]: writing, [candidate.mediaKey]: { ...writing, prompt: 'Yellow coat.' } } },
      [second]: { status: 'ready', selected: imported, history: [imported] },
    }
    const preparedImageWritingBySkill = { [first]: { [skill.id]: {
      prompt: 'Another draft.', promptSkillId: skill.id, negativePrompt: 'Avoid blue.',
      profile: { mode: 'external', source: skill.name, fingerprint: 'director-test' },
    } } }
    // A different character was still writing when this project was closed.
    const pendingImageWriting = { id: 'adrian-checkpoint', context: {
      initialIds: [pending], ids: [pending], force: false, pause: false, writesPrompts: true, selection: skill.id,
      target: { modelKey: 'fixture', label: 'Fixture', parameters: {} },
      outfitNotes: { [pending]: '给阿德里安换上蓝色长外套。' },
    } }
    const saved = await api.write(projectId, 0, { version: 1, library, layout: {}, generation, preparedImageWritingBySkill, pendingImageWriting })
    if (!saved.ok) throw Error('Cannot save the isolated regeneration project')
    return { urls: [(await image('teal')).url, (await image('pink')).url, (await image('olive')).url,
      (await image('orange')).url], upload: draw('cyan') }
  }, { projectId, library, first: first.id, second: second.id, pending: pending.id, original, negative })
  return { first, second, pending, ...images }
}

export async function verifyRegeneration({ app, page, temp, pageErrors }) {
  const { first, second, pending, urls, upload } = await seed(page)
  await app.evaluate((_, urls) => { globalThis.regenerationFixture.urls = urls }, urls)
  const read = () => page.evaluate(async id => (await window.oxlycDesktop.dramaAssets.read(id)).document, projectId)
  const before = await read()
  assert.deepEqual(before.pendingImageWriting.context.ids, [pending.id])
  const opened = app.waitForEvent('window')
  await page.getByRole('button', { name: '全剧资产库', exact: true }).click()
  const child = await opened
  child.on('pageerror', error => pageErrors.push(error.message))
  child.setDefaultTimeout(12000)
  const lib = child.locator('dialog.drama-workspace')
  const sheet = lib.locator('.drama-batch-sheet.is-studio')
  const direct = sheet.locator('[data-direct-generation]')
  const studio = studioControls(sheet)
  const body = sheet.getByRole('textbox', { name: '提示词', exact: true })
  const direction = sheet.locator('.studio-outfit textarea')
  const capture = async name => {
    const file = path.join(temp, 'regenerate-' + name + '.png')
    await child.screenshot({ path: file, animations: 'disabled' })
    console.log('Regeneration screenshot:', file)
  }
  const button = name => lib.getByRole('button', { name, exact: true })
  const pickModel = async name => {
    await sheet.locator('.node-inline-composer__model').click()
    await lib.locator('.drama-parameter-popovers').getByRole('option', { name }).click()
  }
  const open = async asset => {
    if (await button('关闭资产详情').isVisible()) await button('关闭资产详情').click()
    await button('查看 ' + asset.name).click()
    await button('再生成候选图').click()
    await sheet.getByRole('heading', { name: asset.name, exact: true }).waitFor()
    assert.equal(await sheet.getByRole('button', { name: '放弃预览', exact: true }).count(), 0)
  }
  const submit = async (asset, prompt) => {
    const prior = (await read()).generation[asset.id]
    await direct.click()
    await sheet.waitFor({ state: 'hidden' })
    await lib.locator('.drama-notice').filter({ hasText: asset.name }).filter({ hasText: '本批已出图 1 项' }).waitFor()
    const current = await read()
    assert.deepEqual(current.pendingImageWriting, before.pendingImageWriting)
    const result = current.generation[asset.id]
    assert.equal(result.selected.mediaKey, before.generation[asset.id].selected.mediaKey)
    assert.equal(result.history.length, prior.history.length + 1)
    const sent = result.writingByImage[result.history[0].mediaKey]
    assert.equal(sent.prompt, prompt)
    assert.equal(sent.negativePrompt, undefined)
  }
  const checkEdit = async url => {
    const base = sheet.getByRole('img', { name: /当前原型图/ })
    const src = await base.getAttribute('src')
    if (url) assert.equal(src, url)
    else assert.notEqual(src, before.generation[first.id].selected.url)
    await direction.fill('请把风衣换成黑色短夹克。')
    await sheet.locator('[data-direct-generation]:enabled').waitFor()
    await base.evaluate(image => image.decode())
    await capture(url ? 'current-base' : 'uploaded-base')
    await button('移除底图').click()
    assert.equal(await body.inputValue(), entirePrompt)
  }
  // A full replacement intentionally removes the archived exclusion. Submitting,
  // saving or restoring the draft must not add the old text back.
  const revision = original.replace('brown', 'green')
  const pasted = 'A portrait under soft window light.\n' + 'Fine stitching along the collar. '.repeat(35) + 'Full length.'
  try {
    const notice = lib.locator('.drama-analysis-tasks').filter({ hasText: pending.name })
    await notice.waitFor()
    assert.equal(await dragAcrossText(notice.locator('strong'), lib.locator('.drama-production-tools > summary')), '')
    const viewPrompt = button('查看 ' + first.name + ' 的图片提示词')
    await viewPrompt.waitFor()
    await capture('card')
    await viewPrompt.click()
    const reader = child.getByRole('dialog', { name: first.name + ' · 图片提示词', exact: true })
    const archived = reader.getByRole('textbox', { name: '提示词', exact: true })
    assert.equal(await archived.inputValue(), entirePrompt)
    assert.equal(await archived.isEditable(), false)
    assert.equal(await sheet.count(), 0)
    await capture('read')
    await archived.press('ControlOrMeta+a')
    assert.equal(await archived.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)), entirePrompt)
    assert.equal(await archived.evaluate(el => getComputedStyle(el).userSelect), 'text')
    await reader.getByRole('button', { name: '候选图 1', exact: true }).click()
    assert.equal(await archived.inputValue(), 'Yellow coat.\n\nNegative prompt: ' + negative)
    await reader.getByRole('button', { name: '定稿图', exact: true }).click()
    assert.equal(await archived.inputValue(), entirePrompt)
    await reader.getByRole('button', { name: '关闭', exact: true }).click()
    await reader.waitFor({ state: 'hidden' })
    await notice.waitFor()
    assert.deepEqual((await read()).pendingImageWriting, before.pendingImageWriting)
    assert.deepEqual(await app.evaluate(() => globalThis.regenerationFixture.requests), [])
    await viewPrompt.click()
    await reader.getByRole('button', { name: '用此词生成', exact: true }).click()
    await sheet.getByRole('heading', { name: first.name, exact: true }).waitFor()
    assert.equal(await body.inputValue(), entirePrompt)
    await sheet.getByRole('button', { name: '关闭', exact: true }).click()
    await sheet.waitFor({ state: 'hidden' })
    assert.deepEqual((await read()).pendingImageWriting, before.pendingImageWriting)
    assert.deepEqual(await app.evaluate(() => globalThis.regenerationFixture.requests), [])
    await open(first)
    await pickModel(/参数验收 Lib Image/)
    assert.equal(await body.inputValue(), entirePrompt)
    assert.equal(await sheet.getByRole('textbox', { name: /负向提示词/ }).count(), 0)
    assert.equal(await sheet.getByRole('button', { name: /负向提示词|负向词/ }).count(), 0)
    await sheet.getByRole('img', { name: /同角色定稿/ }).evaluate(image => image.decode())
    await capture('original')
    assert.equal(await studio.preview.count(), 0, 'An existing image prompt needs no duplicate preview button')
    // With no manually chosen base, uploading an outfit should use the portrait
    // already on the left. Removing the outfit restores the previous prompt mode.
    const garmentInput = sheet.getByLabel('上传服装参考图 · ' + first.name, { exact: true })
    await garmentInput.setInputFiles({ name: 'coat.png', mimeType: 'image/png', buffer: Buffer.from(upload.split(',')[1], 'base64') })
    const dress = sheet.getByRole('button', { name: '直接换装', exact: true })
    await dress.and(sheet.locator('button:enabled')).waitFor()
    assert.equal(await body.count(), 0)
    assert.equal(await sheet.getByRole('img', { name: /当前原型图/ }).getAttribute('src'), before.generation[first.id].selected.url)
    await sheet.getByRole('button', { name: '移除服装图', exact: true }).click()
    assert.equal(await body.inputValue(), entirePrompt)
    await sheet.getByRole('img', { name: /同角色定稿/ }).waitFor()
    const revisionBar = sheet.getByRole('group', { name: '画布助手改词' })
    const revise = revisionBar.getByRole('textbox', { name: '改词要求' })
    await revise.fill('大衣改成蓝色')
    assert.ok(await direct.isDisabled())
    await revisionBar.getByRole('button', { name: '清空改词要求' }).click()
    await revisionBar.locator('.studio-picker-row').click()
    const modelPicker = child.getByRole('dialog', { name: '改词模型', exact: true })
    await modelPicker.getByRole('group', { name: '文本模型 API' }).getByRole('button', { name: /验收连接 B/ }).click()
    await modelPicker.waitFor({ state: 'hidden' })
    await revisionBar.getByText(/验收连接 B/).waitFor()
    await sheet.getByRole('button', { name: '按原图修改', exact: true }).click()
    const retouch = sheet.getByRole('textbox', { name: '原图修改要求' })
    assert.ok(await direct.isDisabled())
    const retouchText = '把这个人物的帽子摘了'
    await retouch.fill(retouchText)
    await sheet.getByRole('button', { name: '用图片提示词' }).click()
    assert.equal(await body.inputValue(), entirePrompt)
    await sheet.getByRole('button', { name: '关闭', exact: true }).click()
    await open(first)
    await sheet.getByRole('button', { name: '按原图修改', exact: true }).click()
    await pickModel(/参数验收 Lib Image/)
    assert.equal(await retouch.inputValue(), retouchText)
    await capture('retouch')
    await submit(first, retouchText)
    await open(first)
    await pickModel(/参数验收 Lib Image/)
    await sheet.getByRole('button', { name: /用作原型 · / }).click()
    await checkEdit(before.generation[first.id].selected.url)
    await sheet.getByLabel('上传角色原型图 · ' + first.name, { exact: true }).setInputFiles({
      name: 'another-portrait.png', mimeType: 'image/png', buffer: Buffer.from(upload.split(',')[1], 'base64'),
    })
    await checkEdit()
    await sheet.getByRole('button', { name: '关闭', exact: true }).click()
    await sheet.waitFor({ state: 'hidden' })
    await open(first)
    assert.equal(await body.inputValue(), entirePrompt, 'Do not use a prior change request without its base image')
    await pickModel(/参数验收单图/)
    assert.ok(await direct.isEnabled())
    await button('清空提示词').click()
    assert.equal(await body.inputValue(), '')
    assert.ok(await body.evaluate(el => el.ownerDocument.activeElement === el))
    assert.ok(await direct.isDisabled())
    await button('恢复原文').click()
    assert.equal(await body.inputValue(), entirePrompt)
    await body.fill('  ')
    assert.ok(await direct.isDisabled())
    await body.fill(revision)
    assert.ok(await direct.isEnabled())
    await studio.choose('cinematic-director')
    assert.equal(await body.count(), 0)
    await studio.choose('当前图片提示词')
    assert.equal(await body.inputValue(), revision)
    await sheet.getByRole('button', { name: '关闭', exact: true }).click()
    await sheet.waitFor({ state: 'hidden' })
    await open(first)
    assert.equal(await body.inputValue(), revision)
    await sheet.getByRole('button', { name: /用作原型 · / }).click()
    assert.equal(await body.inputValue(), revision)
    await button('只写修改要求').click()
    assert.equal(await direction.inputValue(), '请把风衣换成黑色短夹克。')
    await button('用图片提示词').click()
    assert.equal(await body.inputValue(), revision)
    await button('移除底图').click()
    await pickModel(/参数验收单图/)
    await submit(first, revision)

    await open(second)
    await pickModel(/参数验收单图/)
    assert.equal(await direction.inputValue(), '')
    assert.ok(await direct.isDisabled())
    await direction.fill(pasted)
    assert.ok(await direct.isEnabled())
    await submit(second, pasted)
    await open(first)
    await pickModel(/参数验收 Lib Image/)
    await sheet.getByLabel('上传角色原型图 · ' + first.name, { exact: true }).setInputFiles({
      name: 'new-base.png', mimeType: 'image/png', buffer: Buffer.from(upload.split(',')[1], 'base64'),
    })
    const uploaded = await sheet.getByRole('img', { name: /当前原型图/ }).getAttribute('src')
    assert.notEqual(uploaded, before.generation[first.id].selected.url)
    await button('只写修改要求').click()
    const adjustment = '换一件浅蓝色衬衫。'
    await direction.fill(adjustment)
    await submit(first, adjustment)
    await open(first)
    await pickModel(/参数验收单图/)
    assert.equal(await direction.inputValue(), adjustment)
    assert.ok(await direct.isDisabled(), 'A recovered change request cannot silently run without its reference')
    await direction.fill(pasted)
    assert.equal(await direct.innerText(), '按文字生成新图')
    assert.ok(await direct.isEnabled(), 'Pasting fresh text replaces the old reference requirement')
    await sheet.getByRole('button', { name: '关闭', exact: true }).click()
    const after = await read()
    assert.deepEqual(after.pendingImageWriting, before.pendingImageWriting)
    for (const [key, writing] of Object.entries(before.generation[first.id].writingByImage)) {
      assert.deepEqual(after.generation[first.id].writingByImage[key], writing)
    }
    assert.deepEqual(after.preparedImageWritingBySkill, before.preparedImageWritingBySkill)
    assert.deepEqual(after.library.assets, before.library.assets)
    const { writers, requests } = await app.evaluate(() => globalThis.regenerationFixture)
    assert.deepEqual(writers, [])
    assert.deepEqual(requests, [
      { kind: 'image_edit', prompt: retouchText, references: [before.generation[first.id].selected.url] },
      { kind: 'text_to_image', prompt: revision, references: [] },
      { kind: 'text_to_image', prompt: pasted, references: [] },
      { kind: 'image_edit', prompt: adjustment, references: [uploaded] },
    ])
    console.log('Verified model selection, prompt drafts, one-sentence retouch and direct regeneration. Other previews, original prompt and image remain intact.')
  } catch (error) {
    await child.screenshot({ path: path.join(temp, 'regenerate-failure.png') }).catch(() => {})
    console.error((await child.locator('body').innerText().catch(() => '')).slice(-1800))
    console.error(await app.evaluate(() => globalThis.regenerationFixture))
    throw error
  }
}
