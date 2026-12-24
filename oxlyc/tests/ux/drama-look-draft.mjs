import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { studioControls } from './drama-portrait-studio.mjs'

function libraryWithLook() {
  const { importDramaMasterTable } = createRequire(import.meta.url)('../../dist-electron/shared/drama/model.js')
  const base = '程安（工装裤）'
  const target = '程安（融合光纹）'
  const role = { role_key: 'AN', scenes: [], props: [] }
  const library = importDramaMasterTable({
    meta: { title: '造型草稿验收' }, roles: [{ key: 'AN', name: '程安', type: '主角' }],
    assets: { 人物资产: [[base, '2-1', ''], [target, '2-2', '']], 场景资产: [], 道具资产: [] },
    scene_index: [{ sc: '2-1', scname: '工场' }, { sc: '2-2', scname: '修理厂' }],
    rows: [
      { ...role, sc: '2-1', scname: '工场', asset: base, fit: '赤膊，工装裤。', state: '无' },
      { ...role, sc: '2-2', scname: '修理厂', asset: target,
        fit: '赤膊，工装裤，赤脚。脊背浮现密集光纹。', state: '有｜脊背密集光纹显现，双眼闭合。' },
    ],
    look_edits: { [target]: { source_asset: base } },
  }, undefined, true)
  const prototype = library.assets.find(a => a.canonicalName === base)
  const look = library.assets.find(a => a.canonicalName === target)
  assert.equal(look.dependencies[0].sourceId, prototype.id)
  // Older analysis cards stored only the fit and state, even on a linked look.
  look.prompt = look.sourcePrompt = look.dependencies[0].editPrompt = ''
  return { library, prototype, look }
}

export async function verifyLookDraft(app, page, pageErrors) {
  const projectId = 'drama-ui-test'
  const { library, prototype, look } = libraryWithLook()
  const read = () => page.evaluate(id => window.oxlycDesktop.dramaAssets.read(id), projectId)
  const seed = await page.evaluate(async ({ projectId, library, baseId }) => {
    const api = window.oxlycDesktop.dramaAssets
    const { entries } = await api.listWritingSkills(projectId)
    const writer = entries.find(row => row.name === 'cinematic-director' && row.sourceType === 'folder')
    if (!writer) throw Error('Missing test writing Skill')
    await api.setWritingDefault(projectId, writer.id)
    const picture = document.createElement('canvas')
    picture.width = picture.height = 32
    picture.getContext('2d').fillRect(0, 0, 32, 32)
    const selected = await api.image(projectId, '原型.png', picture.toDataURL())
    const generation = { [baseId]: { status: 'ready', selected, history: [selected] } }
    const saved = await api.write(projectId, 0, { version: 1, library, layout: {}, generation })
    if (!saved.ok) throw Error('Failed to seed the isolated look draft')
    return selected.url
  }, { projectId, library, baseId: prototype.id })
  const before = await read()
  const opened = app.waitForEvent('window')
  await page.getByRole('button', { name: '全剧资产库', exact: true }).click()
  const child = await opened
  child.on('pageerror', error => pageErrors.push(error.message))
  child.setDefaultTimeout(15000)
  const lib = child.locator('dialog.drama-workspace')
  await lib.getByRole('button', { name: '查看 ' + look.name, exact: true }).click()
  await lib.getByRole('button', { name: '生成图片', exact: true }).click()
  const plan = lib.getByRole('region', { name: '批量出图计划', exact: true })
  const card = plan.getByRole('group', { name: '角色原型 · ' + look.name, exact: true })
  assert.equal(await card.getByRole('img', { name: /当前原型图/u }).getAttribute('src'), seed)
  const studio = studioControls(plan)
  await studio.choose('cinematic-director')
  await studio.checkSource('cinematic-director')
  const instructions = card.getByRole('textbox', { name: '本次造型要求 · ' + look.name, exact: true })
  const draft = await instructions.inputValue()
  assert.match(draft, /工装裤/u)
  assert.match(draft, /脊背.*光纹/u)
  assert.match(draft, /双眼闭合/u)
  const edited = '保持赤脚，背部光纹减弱。'
  await instructions.fill(edited)
  assert.equal(await instructions.inputValue(), edited)
  await instructions.fill('')
  assert.equal(await instructions.inputValue(), '')
  await card.getByRole('button', { name: '恢复原文', exact: true }).click()
  assert.equal(await instructions.inputValue(), draft)
  await studio.choose('直接使用资产卡现有提示词')
  const direct = await card.getByRole('textbox', { name: '本次生图提示词 · ' + look.name, exact: true }).inputValue()
  assert.match(direct, /光纹/u)
  assert.match(direct, /双眼闭合/u)
  assert.doesNotMatch(direct, /只调整以下衣装/u)
  await plan.getByRole('button', { name: '关闭', exact: true }).click()
  await plan.waitFor({ state: 'hidden' })
  const after = await read()
  assert.deepEqual(after.document.library.assets, before.document.library.assets)
  assert.deepEqual(after.document.generation, before.document.generation)
  assert.deepEqual(after.document.preparedImageWritingBySkill, before.document.preparedImageWritingBySkill)
  assert.deepEqual(await app.evaluate(() => globalThis.lookDraftCalls ?? []), [])
  console.log('Verified analysis look details, editing, clearing, restoring and direct prompt with no model requests or saved-card changes.')
}
