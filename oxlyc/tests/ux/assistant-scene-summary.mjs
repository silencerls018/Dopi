import assert from 'node:assert/strict'
import { closeSceneMenu, currentSceneName, openSceneMenu, switchCanvasScene } from './helpers/canvasScenes.mjs'

const projectId = 'script-scene-summary'
const note = '上次整理的服装样片和场景参考图，等待美术组确认下一版制作材料和灯光细节'
const script = [
  '按以下剧本写视频提示词',
  '第一集', '第一场 车站 日 内', '△林岚在站台等车。',
  '第二场 车厢 日 内', '△林岚发现一封信。',
  '第三场 旅馆 夜 内', '△林岚打开行李箱。',
  '第二集', '第一场 客厅 日 内', '△林岚拨通电话。',
]
const shots = [
  ['1-1', '等车', '林岚站在站台边。'],
  ['1-2', '发现一封信', '近景。林岚翻开信封。'],
  ['1-3', '打开行李箱', 'Hotel room, 林岚打开行李箱。'],
  ['2-1', '拨通电话', '客厅\n电话接通。'],
]
const attachmentShots = [
  ['5-1', '返回站台', '大雪中，林岚再次走上站台。'],
  ['5-2', '列车进站', '视野远处，列车缓缓进站。'],
]

const savedProject = page => page.evaluate(id => window.oxlycDesktop.projects.read(id), projectId)

async function openProject(app, create = false) {
  const page = await app.firstWindow()
  await page.waitForURL(/index\.html/)
  await page.waitForLoadState('domcontentloaded')
  await page.evaluate(async ({ projectId, note, create }) => {
    if (create) {
      for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
      localStorage.setItem('oxlyc:canvas-assistant:v1:' + JSON.stringify([projectId, 'canvas-1-1']),
        JSON.stringify({ mode: 'native', agent: 'workbuddy', modelsByAgent: { workbuddy: 'qa' } }))
      const snapshot = { nodes: [{ id: 'keep', title: '原有便签', kind: 'text', prompt: '保留', position: { x: 0, y: 0 } }], edges: [], groups: [] }
      await window.oxlycDesktop.projects.create({ id: projectId, name: '自动分场验收', version: 2,
        payload: { generationCanvas: snapshot, activeGenerationCanvasId: 'canvas-1-1', generationCanvases: [
          { id: 'canvas-1-1', name: '1-1', createdAt: 1, updatedAt: 1, snapshot },
          { id: 'manual', name: '自建参考', sceneSummary: note, createdAt: 1, updatedAt: 1, snapshot: { nodes: [], edges: [], groups: [] } },
        ] } })
    }
    location.hash = '/studio?projectId=' + projectId
  }, { projectId, note, create })
  await page.reload()
  await currentSceneName(page).filter({ hasText: /^1-1$/ }).waitFor({ timeout: 45000 })
  return page
}

async function checkCustomScene(page) {
  const menu = await openSceneMenu(page, null)
  const item = menu.getByRole('menuitem', { name: '自建参考', exact: true })
  await item.waitFor()
  assert.equal(await item.locator('span.truncate').innerText(), '自建参考 · ' + note)
  assert.equal(await item.getAttribute('title'), '自建参考 · ' + note)
  assert.equal(await item.getAttribute('aria-description'), note)
  assert.ok(await item.locator('span.truncate').evaluate(el =>
    el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === 'ellipsis'))
  assert.ok(await menu.evaluate(el => el.scrollWidth <= el.clientWidth))
  await closeSceneMenu(page)
}

async function writeShots(app, page, request, batch, expected) {
  await page.getByRole('textbox', { name: '画布助手输入' }).fill(request)
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await page.locator('.canvas-chat__waiting').getByText('WorkBuddy 等待测试回包', { exact: true }).waitFor()
  assert.deepEqual(await app.evaluate(() => global.connectWorkBuddyTools()), { projectId, canvasId: 'canvas-1-1' })
  const call = (name, args) => app.evaluate(async (_, { name, args }) => {
    const reply = await global.pendingWorkBuddy.tools.callTool(name, args)
    if (reply.isError) throw Error(reply.content[0].text)
    return JSON.parse(reply.content[0].text)
  }, { name, args })
  try {
    const message = await app.evaluate(() => global.pendingWorkBuddy.input.message)
    assert.match(message, /oxlyc_scene_canvas/)
    const beforeWriting = await savedProject(page)
    assert.deepEqual(beforeWriting.payload.generationCanvases.filter(c => c.id !== 'manual').map(c => c.name), expected.map(([scene]) => scene))
    await call('oxlyc_resolve_canvas_request', { userQuote: request.split('\n')[0] || '请查看这些附件。', target: '本次剧本的视频提示词', effects: ['create'] })
    if (batch === shots) {
      await assert.rejects(call('oxlyc_scene_canvas', { action: 'place', scene: '9-9',
        drafts: [{ key: 'script:9-9:1', title: '9-9 · 镜头一', prompt: '范围外草稿', kind: 'video' }] }), /本次剧本/u)
    }
    for (const [scene, , prompt] of batch) {
      const args = { action: 'place', scene, drafts: [{ key: 'script:' + scene + ':1', title: scene + ' · 镜头一', prompt, kind: 'video' }] }
      const result = await call('oxlyc_scene_canvas', args)
      assert.equal(result.created, false, 'Canvas must exist before the prompt is delivered')
      assert.equal(result.placed.length, 1)
      assert.deepEqual((await call('oxlyc_scene_canvas', args)).placed, result.placed)
    }
  } finally {
    await app.evaluate(() => { global.pendingWorkBuddy.endTools(); global.pendingWorkBuddy.finish('本轮已写完。') })
  }
  await page.getByRole('button', { name: '停止回复' }).waitFor({ state: 'hidden' })
}

// node tests/ux/assistant-scene-canvas-desktop.e2e.mjs --scene-summary
export async function verifyScriptScenes(app) {
  const page = await openProject(app, true)
  await checkCustomScene(page)
  const launcher = page.locator('.generation-canvas-v2-assistant__launcher')
  if (await launcher.isVisible()) await launcher.click()
  await writeShots(app, page, script.join('\n'), shots, shots)
  await page.waitForFunction(() => /新建\s*3\s*个.*沿用\s*1\s*个.*场次画布.*4\s*个视频草稿/u.test(document.body.innerText))
  const file = '第五集剧本.txt'
  await page.getByLabel('添加聊天文件').setInputFiles({
    name: file, mimeType: 'text/plain', buffer: Buffer.from('第一场 车站 夜 外\n△林岚返回站台。\n第二场 站台 夜 外\n△列车进站。'),
  })
  await page.locator('.canvas-assistant__composer').getByText(file, { exact: true }).waitFor()
  const all = [...shots, ...attachmentShots]
  await writeShots(app, page, '', attachmentShots, all)
  await page.waitForFunction(() => /新建\s*2\s*个场次画布.*2\s*个视频草稿/u.test(document.body.innerText))
  const { payload } = await savedProject(page)
  assert.equal(payload.activeGenerationCanvasId, 'canvas-1-1')
  const entries = payload.generationCanvases
  assert.equal(entries.length, all.length + 1)
  assert.equal(entries.find(c => c.id === 'manual').sceneSummary, note)
  assert.equal(entries.find(c => c.id === 'canvas-1-1').snapshot.nodes.find(n => n.id === 'keep').prompt, '保留')
  for (const [scene, action, prompt] of all) {
    const canvas = entries.find(c => c.name === scene)
    assert.ok(canvas.sceneSummary?.includes(action), JSON.stringify([scene, canvas.sceneSummary]))
    assert.deepEqual(canvas.snapshot.nodes.filter(n => n.kind === 'video').map(n => n.prompt), [prompt])
  }
  console.log('PASS · 多集粘贴及单集附件按六场保存视频提示词，重试未重复建稿，保留已有手工内容')
  return entries.map(({ id, name, sceneSummary }) => ({ id, name, sceneSummary }))
}

export async function verifyRestartedScriptScenes(app, saved) {
  const page = await openProject(app)
  const { payload } = await savedProject(page)
  assert.deepEqual(payload.generationCanvases.map(({ id, name, sceneSummary }) => ({ id, name, sceneSummary })), saved)
  await checkCustomScene(page)
  for (const episode of [1, 2, 5]) {
    const menu = await openSceneMenu(page, episode)
    const scenes = saved.filter(scene => scene.name.startsWith(episode + '-'))
    assert.equal(await menu.getByRole('menuitem').count(), scenes.length)
    for (const { name, sceneSummary } of scenes) {
      const item = menu.getByRole('menuitem', { name, exact: true })
      assert.equal(await item.locator('span.truncate').innerText(), name + ' · ' + sceneSummary)
      assert.equal(await item.getAttribute('title'), name + ' · ' + sceneSummary)
      assert.equal(await item.getAttribute('aria-description'), sceneSummary)
    }
    if (episode === 1 && process.env.OXLYC_SCENE_MENU_CAPTURE) await menu.screenshot({ path: process.env.OXLYC_SCENE_MENU_CAPTURE })
    await closeSceneMenu(page)
  }
  await switchCanvasScene(page, 2, '2-1')
  await currentSceneName(page).filter({ hasText: /^2-1$/ }).waitFor()
  assert.match(await page.locator('.workbench-current-scene').getAttribute('title'), /拨通电话/)
  console.log('PASS · 重启后场号、说明和悬浮文案保留，长说明截断，场次仍能直接切换')
}
