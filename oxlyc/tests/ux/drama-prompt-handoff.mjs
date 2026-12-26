import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { studioControls } from './drama-portrait-studio.mjs'

/** Exercise the real assistant write API against a new temporary project. No provider is called. */
export async function verifyPromptHandoff({ app, page, native, sample, temp, pageErrors }) {
  const project = 'drama-ui-test'
  const { importDramaMasterTable } = await import('../../dist-electron/shared/drama/model.js')
  const library = importDramaMasterTable(sample)
  const base = library.assets.find(a => a.category === 'character')
  const prop = library.assets.find(a => a.name === '车票')
  const name = '林岚（成年）'
  const oldPrompt = native ? '年龄增长，头发剪短。' : '将雨衣换成深蓝色。'
  if (!native) base.prompt = base.sourcePrompt = '中文：旅客在站台上。' + '\nEnglish: A traveler on the platform.\nEnglish: Another traveler.'
  const adult = { ...base, id: 'adult', name, canonicalName: name, sourceName: name, variant: '成年',
    dependencies: [{ sourceId: base.id, sourceName: base.canonicalName, editPrompt: oldPrompt }],
    prompt: oldPrompt, sourcePrompt: oldPrompt }
  library.assets.push(adult)
  const original = 'Printed on cream paper, with a small tear near the lower left corner.'
  const writer = await page.evaluate(async ({ project, library, prop, original }) => {
    const api = window.oxlycDesktop.dramaAssets
    const choices = (await api.listWritingSkills(project)).entries
    const writer = choices.find(item => item.name === 'cinematic-director')
    await api.setWritingDefault(project, '')
    const writing = { promptSkillId: writer.id, profile: { mode: 'external', source: writer.name, fingerprint: 'ink' }, prompt: original }
    const current = await api.read(project)
    const result = await api.write(project, current.revision, { version: 1, library, generation: {}, layout: {},
      preparedImageWritingBySkill: { [prop.id]: { [writer.id]: writing } } })
    if (!result.ok) throw Error('Could not seed the isolated drama library')
    return writer
  }, { project, library, prop, original })
  const prompt = [
    'Film still. A young traveler stands beneath the iron canopy of a mountain railway station in the rain.',
    'An indigo coat frames her profile. A soft band of light from the booking office falls across her face.',
    'She looks over her shoulder as the last train approaches. Worn tiles shine under the station lamps.',
    'The framing follows the platform edge toward the distant trees, with a single silhouette in the foreground.',
    'Soft overcast light. Fine grain. The fabric is scuffed along the sleeves and marked with dark rain drops.',
    'The reflections in the glass repeat the rhythm of the roof beams. The platform is clear of luggage.',
    'A faded canvas satchel rests against the left hip. The brass buckle catches a small glint from the signal.',
    'Strong sense of depth, natural skin texture, muted shadow detail, cool blues with a warm window in the distance.',
  ].join('\n\n')
  const editPrompt = 'Age the traveler in image 1 into an adult wearing an indigo coat.'
  const result = await app.evaluate(async (_, { project, prompt, editPrompt }) => {
    const run = args => globalThis.rewriteExistingAssets(project, args)
    const first = await run({ action: 'read', assetIds: ['adult'], rules: '保留完整电影剧照模板，独立保存参考图指令。' })
    return run({ action: 'submit', ...first.scope, version: first.version, changes: [{ id: 'adult', prompt, editPrompt }] })
  }, { project, prompt, editPrompt })
  assert.equal(result.status, 'preview')
  const btn = (parent, name) => parent.getByRole('button', { name, exact: true })
  const open = async () => {
    const popup = native && app.waitForEvent('window')
    await btn(page, '全剧资产库').click()
    const owner = native ? await popup : page
    if (native) owner.on('pageerror', error => pageErrors.push(error.message))
    owner.setDefaultTimeout(9000)
    const lib = owner.locator('dialog.drama-workspace')
    await lib.waitFor()
    if (native) {
      const win = await app.browserWindow(owner)
      await win.evaluate(w => { w.restore(); w.setContentSize(1340, 870); w.webContents.setZoomFactor(1) })
    }
    return { owner, lib }
  }
  const { owner, lib } = await open()
  if (native) await owner.evaluate(() => {
    const html = document.documentElement
    html.dataset.theme = 'dark'
    html.dataset.oxlycColorScheme = 'dark'
    html.setAttribute('data-mantine-color-scheme', 'dark')
    html.style.colorScheme = 'dark'
  })
  console.log('Prompt handoff screenshots', temp)
  const screenshot = name => owner.screenshot({ path: path.join(temp, name + '.png'), animations: 'disabled' })
  const plan = lib.locator('.drama-batch-sheet.is-studio')
  const studio = studioControls(plan)
  const saved = studio.saved.getByRole('textbox', { name: '已保存的提示词' })
  try {
    await btn(lib, '查看候选提示词').waitFor()
    await screenshot('candidates')
    await btn(lib, '候选提示词 · ' + name).click()
    const reader = lib.getByRole('dialog', { name: name + ' · 资产提示词' })
    assert.equal(await reader.getByRole('textbox').inputValue(), prompt)
    await reader.getByRole('combobox').selectOption('pending-edit')
    assert.equal(await reader.getByRole('textbox').inputValue(), editPrompt)
    await btn(reader, '关闭').click()
    await btn(lib, '查看候选提示词').click()
    const review = lib.getByRole('region', { name: '提示词审核' })
    await review.getByText('用户自定义模板', { exact: true }).waitFor()
    assert.equal(await review.locator('.prompt-review-pair > :last-child p').first().textContent(), prompt)
    await btn(review, '应用选中项（1）').click()
    await review.waitFor({ state: 'hidden' })
    await btn(lib, '查看候选提示词').waitFor({ state: 'detached' })
    const doc = await page.evaluate(async id => (await window.oxlycDesktop.dramaAssets.read(id)).document, project)
    const card = doc.library.assets.find(asset => asset.id === 'adult')
    assert.equal(card.prompt, prompt)
    assert.equal(card.dependencies[0].editPrompt, editPrompt)
    await btn(lib, '查看 车票').click()
    await btn(lib, '生成图片').click()
    await studio.source.getByText(writer.name, { exact: true }).waitFor()
    assert.equal(await saved.inputValue(), original)
    await studio.checkSource(writer.name)
    await btn(plan, '关闭').click()
    await btn(lib, '查看 ' + name).click()
    await btn(lib, '生成图片').click()
    await studio.source.getByText('用户自定义模板', { exact: true }).waitFor()
    assert.equal(await saved.inputValue(), prompt)
    assert.equal(await studio.writer.count(), 0)
    await screenshot('template')
    await btn(plan, '查看提示词来源').click()
    assert.equal(await reader.getByRole('textbox').inputValue(), prompt)
    await reader.getByRole('combobox').selectOption('link-0')
    assert.equal(await reader.getByRole('textbox').inputValue(), editPrompt)
    await owner.keyboard.press('Escape')
    await reader.waitFor({ state: 'detached' })
    assert.equal(await saved.inputValue(), prompt)
    const height = await saved.evaluate(el => el.clientHeight)
    assert.ok(height > 200, 'Editor should have space for more than five lines')
    const panelY = () => plan.locator('.studio-controls').evaluate(el => el.scrollTop)
    await saved.hover()
    const initial = await panelY()
    await owner.mouse.wheel(0, 380)
    await owner.waitForFunction(el => el.scrollTop > 0, await saved.elementHandle())
    assert.equal(await panelY(), initial)
    await saved.evaluate(el => { el.scrollTop = el.scrollHeight })
    await owner.mouse.wheel(0, 900)
    await saved.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assert.equal(await panelY(), initial)
    await saved.evaluate(el => { el.scrollTop = 0 })
    await btn(plan, '放大已保存的提示词').click()
    const full = owner.getByRole('dialog', { name: '放大查看已保存的提示词' })
    const expanded = full.getByRole('textbox')
    assert.equal(await expanded.inputValue(), prompt)
    assert.ok(await expanded.evaluate(el => el.clientHeight) > height)
    await screenshot('expanded')
    await expanded.fill(prompt + '\n\nKeep the platform empty.')
    await owner.keyboard.press('Escape')
    await full.waitFor({ state: 'detached' })
    assert.equal(await saved.inputValue(), prompt + '\n\nKeep the platform empty.')
    await btn(studio.saved, '恢复原文').click()
    assert.equal(await saved.inputValue(), prompt)
    if (native) {
      const win = await app.browserWindow(owner)
      await win.evaluate(w => { w.setContentSize(850, 620); w.webContents.setZoomFactor(1.25) })
      await owner.waitForFunction(() => Math.abs(innerWidth - 680) < 3 && Math.abs(innerHeight - 496) < 3)
      assert.ok(await plan.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
      assert.ok(await plan.evaluate(el => el.getBoundingClientRect().right <= innerWidth + 1 &&
        [...el.querySelectorAll('.studio-body,.studio-controls')].every(node => node.scrollWidth <= node.clientWidth + 1)))
      assert.ok(await studio.preview.evaluate(button => {
        const r = button.getBoundingClientRect()
        return button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
      }))
      writeFileSync(path.join(temp, 'narrow.png'), Buffer.from(await win.evaluate(async w =>
        (await w.webContents.capturePage()).toPNG().toString('base64')), 'base64'))
    } else {
      const correction = plan.locator('.drama-batch-inline-writing').getByRole('textbox', { name: '成品提示词', exact: true })
      const fix = btn(plan, '核对「' + base.name + '」提示词')
      await fix.click()
      await owner.waitForFunction(el => el === document.activeElement, await correction.elementHandle())
      assert.equal(await correction.inputValue(), base.prompt)
      const corrected = 'A single traveler waiting on the platform.'
      await correction.fill(corrected)
      await fix.waitFor({ state: 'detached' })
      await studio.preview.click()
      const review = lib.getByRole('region', { name: '确认生图提示词' })
      const output = review.getByRole('textbox', { name: '成品提示词', exact: true })
      await review.waitFor()
      const select = review.locator('.drama-writing-preview select')
      await select.selectOption('adult')
      assert.equal(await output.inputValue(), prompt)
      await select.selectOption(base.id)
      assert.equal(await output.inputValue(), corrected)
      const updated = await page.evaluate(async id => (await window.oxlycDesktop.dramaAssets.read(id)).document, project)
      assert.equal(updated.library.assets.find(asset => asset.id === base.id).prompt, base.prompt)
    }
    console.log('Verified template candidate, card, reference instruction, non-default Skill, wheel containment and large editor.')
  } catch (error) {
    await screenshot('failure')
    throw error
  }
}
