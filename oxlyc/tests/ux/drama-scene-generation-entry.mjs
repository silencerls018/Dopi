import assert from 'node:assert/strict'
import path from 'node:path'

export async function verifySceneGenerationEntry({ app, page, pageErrors, temp }) {
  const created = app.waitForEvent('window')
  await page.getByRole('button', { name: '全剧资产库', exact: true }).click()
  const child = await created
  child.setDefaultTimeout(8000)
  child.on('pageerror', e => { pageErrors.push(e.message); console.error('Library renderer:', e.message) })
  const lib = child.locator('dialog.drama-workspace')
  const button = (scope, name) => scope.getByRole('button', { name, exact: true })
  const courtyard = '三清观·庭院1-1'
  const room = '三清观·卧房1-2'
  const data = {
    meta: { title: '三清观场景验收' }, roles: [], rows: [],
    assets: { 人物资产: [], 道具资产: [], 场景资产: [[courtyard, '1-1', 'The courtyard of a Taoist temple.'], [room, '1-2', 'A room lit by a candle.']] },
    scene_index: [{ sc: '1-1', scname: '观门前', scenes: [courtyard] }, { sc: '1-2', scname: '卧房', scenes: [room] }],
  }
  await button(lib, '导入已有工作稿').click()
  await lib.locator('.drama-file input').setInputFiles({ name: 'scene.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) })
  await button(lib, '铺入资产库').click()
  const plan = lib.getByRole('region', { name: '批量出图计划', exact: true })
  const review = lib.getByRole('region', { name: '确认生图提示词', exact: true })
  const inspector = lib.locator('.drama-inspector')
  const generate = button(inspector, '生成图片')
  const open = async name => {
    await button(lib, '查看 ' + name).click()
    await generate.click()
  }
  await open(room)
  await plan.getByRole('heading', { name: room, exact: true }).waitFor()
  await button(plan.locator('footer'), '关闭').click()
  console.log('An ungenerated scene opened its own visible generation plan.')

  await open(courtyard)
  await plan.getByRole('radio', { name: '直接使用资产卡现有提示词', exact: true }).click()
  await plan.locator('.node-inline-composer__model').click()
  await lib.locator('.drama-parameter-popovers').getByRole('option', { name: /参数验收单图/ }).click()
  await button(plan, '预览提示词').click()
  await review.waitFor()
  const prompt = review.getByRole('textbox', { name: '成品提示词', exact: true })
  assert.equal(await prompt.inputValue(), 'The courtyard of a Taoist temple.')
  const revised = 'The temple courtyard at dusk, with an open gate.'
  await prompt.fill(revised)
  await button(review.locator('footer'), '关闭').click()
  const projectId = 'drama-ui-test'
  const savedPreview = () => page.evaluate(async id => (await window.oxlycDesktop.dramaAssets.read(id)).document.pendingImageWriting, projectId)
  await page.waitForFunction(async ({ id, revised }) => {
    const { document } = await window.oxlycDesktop.dramaAssets.read(id)
    return Object.values(document.pendingImageWriting?.ready?.edits ?? {}).some(edit => edit.prompt === revised)
  }, { id: projectId, revised })
  const saved = await savedPreview()
  await open(courtyard)
  await review.getByRole('heading', { name: courtyard, exact: true }).waitFor()
  assert.equal(await prompt.inputValue(), revised)
  await button(review.locator('footer'), '关闭').click()

  const conflict = child.getByRole('dialog', { name: '已有写词预览', exact: true })
  await open(room)
  await conflict.waitFor()
  assert.deepEqual(await conflict.locator('dd').allTextContents(), [courtyard, room])
  await conflict.screenshot({ path: path.join(temp, 'scene-preview-conflict.png') })
  await button(conflict, '返回').click()
  await conflict.waitFor({ state: 'hidden' })
  assert.equal(await inspector.getByLabel('资产名称', { exact: true }).inputValue(), room)
  assert.deepEqual(await savedPreview(), saved)
  await generate.click()
  await conflict.waitFor()
  await child.keyboard.press('Escape')
  await conflict.waitFor({ state: 'hidden' })
  assert.ok(await generate.isVisible())
  assert.deepEqual(await savedPreview(), saved)
  await generate.click()
  await button(conflict, '查看已有预览').click()
  await review.getByRole('heading', { name: courtyard, exact: true }).waitFor()
  assert.equal(await prompt.inputValue(), revised)
  await button(review.locator('footer'), '关闭').click()
  await open(room)
  await button(conflict, '放弃旧预览并切换').click()
  await plan.getByRole('heading', { name: room, exact: true }).waitFor()
  assert.equal(await savedPreview(), undefined)
  assert.deepEqual(pageErrors, [])
  assert.equal(await app.evaluate(() => globalThis.rejectedSceneGenerationCalls || 0), 0)
  console.log('Verified same-scene resume, Return/Escape preserving edited prompts, opening the previous review and switching to the requested scene. No model submission occurred.')
}
