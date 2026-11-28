// Production Electron integration with isolated projects, real project IPC and real SQLite; no model calls.
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'

const require = createRequire(import.meta.url)
const root = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-reset-desktop-'))
const userData = path.join(temp, 'user-data'), hermes = path.join(temp, 'hermes')
const output = path.join(root, '.artifacts/project-task-reset-desktop')
for (const folder of [userData, hermes, output]) fs.mkdirSync(folder, { recursive: true })
const python = path.resolve(root, '../.runtime/hermes-venv/Scripts/python.exe')
const source = path.resolve(root, '../Hermes')
const boardId = project => 'oxlyc-' + crypto.createHash('sha256').update(project).digest('hex').slice(0, 20)
function sql(script, ...args) {
  const result = spawnSync(python, ['-X', 'utf8', '-c', script, ...args], { windowsHide: true, encoding: 'utf8', timeout: 15000, env: { ...process.env, HERMES_HOME: hermes, PYTHONPATH: source } })
  if (result.status !== 0) throw new Error(result.stderr || result.error?.message)
  return result.stdout.trim() ? JSON.parse(result.stdout.trim()) : null
}
for (const project of ['fixture-a', 'fixture-b']) {
  const dir = path.join(hermes, 'kanban', 'boards', boardId(project))
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'board.json'), JSON.stringify({ project_id: project, name: project, slug: boardId(project) }))
  sql(`from pathlib import Path\nfrom hermes_cli import kanban_db as kb\nimport sys\nconn=kb.connect(Path(sys.argv[1]))\ntask=kb.create_task(conn,title='历史任务',assignee='screenwriter',project_id=sys.argv[2],initial_status='running')\nconn.execute("UPDATE tasks SET id=?,status='done',worker_pid=NULL,result='{}' WHERE id=?",('task-'+sys.argv[2],task));conn.commit();conn.close()`, path.join(dir, 'kanban.db'), project)
}
const exportedFile = path.join(temp, 'exported-prompts.md')
fs.writeFileSync(exportedFile, '已导出的提示词应保留')
const stamp = Date.now()
const ledger = { schema: 'prompt-export-ledger/v2', updatedAt: stamp, entries: ['fixture-a', 'fixture-b'].map(project => ({
  boardId: boardId(project), taskId: 'task-' + project, projectId: project, sessionId: 'session-' + project,
  resultHash: 'fixture', state: 'complete', attempts: 1, updatedAt: stamp,
  destinations: { project: { path: exportedFile, status: 'written', updatedAt: stamp }, desktop: { path: exportedFile, status: 'written', updatedAt: stamp } },
})) }
fs.writeFileSync(path.join(userData, 'prompt-export-ledger-v1.json'), JSON.stringify(ledger))
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, `const {app,BrowserWindow,ipcMain}=require('electron');
app.setAppPath(${JSON.stringify(root)});BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_event,win)=>win.hide());
const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{
if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};
// Native BOT view runs its real iframe bridge with deterministic read-only roster responses.
if(channel==='oxlyc:bots:desktop'&&args[1]?.kind!=='work-state'){
const request=args[1];if(request.kind==='prepare')return{profile:'oxlyc',storage:{'group-chats':{}}};
if(request.method==='profiles.list')return{profiles:[],bot_mode_protocol:true};
if(request.method==='profiles.sessions'||request.method==='session.list')return{sessions:[]};
return{};}
return listener(...args)});require(${JSON.stringify(path.join(root, 'dist-electron/main.js'))});`)
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: userData, OXLYC_SETTINGS_DIR: userData, OXLYC_PROJECTS_DIR: path.join(temp, 'projects'), HERMES_HOME: hermes,
  OXLYC_HERMES_PYTHON: python, OXLYC_HERMES_SOURCE_DIR: source }
delete env.VITE_DEV_SERVER_URL; delete env.OXLYC_DESKTOP_DEV
const app = await electron.launch({ executablePath: require('electron'), args: [entry, `--user-data-dir=${userData}`], cwd: root, env })
try {
  const page = await app.firstWindow()
  page.setDefaultTimeout(20000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 900))
  await page.waitForLoadState('domcontentloaded')
  await page.evaluate(stamp => {
    const doc = text => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })
    const node = id => ({ id, kind: 'text', title: '画布保留的文档', position: { x: 0, y: 0 }, size: { width: 320, height: 230 }, categoryId: 'shots', renderKind: 'shot-frame', shotIndex: 1, prompt: '', contentJson: doc('已经落画布，不应被清空'), status: 'idle' })
    const canvas = id => ({ nodes: [node(id)], edges: [], groups: [], selectedNodeIds: [] })
    for (const [id, name] of [['fixture-a', '测试项目甲'], ['fixture-b', '测试项目乙']]) {
      window.oxlycDesktop.projects.create({ id, name, payload: {
        generationCanvas: canvas(id + '-node'), generationCanvases: [
          { id: 'canvas-1', name: '1-1', snapshot: canvas(id + '-node'), createdAt: stamp, updatedAt: stamp },
          { id: 'canvas-2', name: '1-2', snapshot: canvas(id + '-second-node'), createdAt: stamp, updatedAt: stamp },
        ], activeGenerationCanvasId: 'canvas-1', workbenchDocument: { version: 1, title: '测试剧本', contentJson: doc('他推开门，看着雨停。'), updatedAt: stamp },
        directorPromptArchive: [{ id: 'archive', taskId: 'task-' + id, sceneCode: '__full__', sceneTitle: '全文', scriptTitle: '测试剧本', completedAt: stamp,
          variants: { '15s': [], '30s': [{ unitId: 'U01', shotIds: ['S01'], durationSeconds: 30, audibleSpeaker: '', prompt: '导演提示词：他推开门，看着雨停。' }] } }],
      } })
    }
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN'); localStorage.setItem('oxlyc-color-scheme', 'light')
    localStorage.setItem('oxlyc.creation-background.v1', 'starfield')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    location.hash = '/studio?projectId=fixture-a'
  }, stamp)
  await page.reload()
  await page.getByRole('button', { name: '清空任务', exact: true }).waitFor()
  await page.getByRole('button', { name: '创作', exact: true }).click()
  await page.locator('.workbench-creation').waitFor({ state: 'visible' })
  await page.getByRole('button', { name: /30.*秒/ }).waitFor()
  await page.evaluate(() => document.fonts.ready)
  await page.mouse.move(1000, 450)
  await page.screenshot({ path: path.join(output, 'creation-light.png') })
  const theme = await page.locator('.workbench-editor').evaluate(element => ({ bg: getComputedStyle(element).backgroundColor, ink: getComputedStyle(element).color }))
  assert.equal(theme.bg, 'rgba(255, 255, 255, 0.9)')
  await page.setViewportSize({ width: 1000, height: 740 })
  assert.equal(await page.evaluate(() => innerWidth), 1000)
  await page.screenshot({ path: path.join(output, 'creation-light-compact.png') })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false)
  await page.setViewportSize({ width: 1400, height: 900 })
  const projectRail = page.getByRole('button', { name: '项目库', exact: true })
  await projectRail.click()
  await page.getByRole('button', { name: '测试项目乙', exact: true }).click()
  await page.waitForFunction(() => location.hash.includes('fixture-b'))
  assert.equal(await page.locator('.workbench-shell[data-workspace-mode]').getAttribute('data-workspace-mode'), 'creation')
  await projectRail.click()
  await page.getByRole('button', { name: '测试项目甲', exact: true }).click()
  await page.waitForFunction(() => location.hash.includes('fixture-a'))
  await page.getByRole('button', { name: 'BOT 模式', exact: true }).click()
  await page.locator('iframe[title="Hermes 官方 Bots 与群聊"]').waitFor({ state: 'visible' })
  await projectRail.click()
  await page.getByRole('button', { name: '测试项目乙', exact: true }).click()
  await page.waitForFunction(() => location.hash.includes('fixture-b'))
  assert.equal(await page.locator('iframe[title="Hermes 官方 Bots 与群聊"]').count(), 1)
  await page.getByRole('button', { name: '创作', exact: true }).click()
  await page.locator('.workbench-creation').waitFor({ state: 'visible' })
  await projectRail.click()
  await page.getByRole('button', { name: '测试项目甲', exact: true }).click()
  await page.waitForFunction(() => location.hash.includes('fixture-a'))
  await page.mouse.move(1000, 450)
  const before = await page.evaluate(async () => await window.oxlycDesktop.projects.readAsync('fixture-a'))
  const otherBefore = await page.evaluate(async () => await window.oxlycDesktop.projects.readAsync('fixture-b'))
  await page.getByRole('button', { name: '清空任务', exact: true }).click()
  await page.locator('[data-confirm-dialog-cancel]').click()
  const afterCancel = await page.evaluate(async () => await window.oxlycDesktop.projects.readAsync('fixture-a'))
  assert.deepEqual(afterCancel.payload.directorPromptArchive, before.payload.directorPromptArchive)
  await page.evaluate(() => window.oxlycDesktop.bots.desktop('fixture-a', { kind: 'work-state', running: true }))
  await page.getByRole('button', { name: '清空任务', exact: true }).click()
  await page.locator('[data-confirm-dialog-confirm]').click()
  await page.getByText(/当前项目还有运行中的会话，请先停止，再清空记录/).waitFor()
  assert.equal((await page.evaluate(async () => await window.oxlycDesktop.projects.readAsync('fixture-a'))).payload.directorPromptArchive.length, 1)
  await page.evaluate(() => window.oxlycDesktop.bots.desktop('fixture-a', { kind: 'work-state', running: false }))
  await page.getByRole('button', { name: '清空任务', exact: true }).click()
  await page.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {}))))
  await page.screenshot({ path: path.join(output, 'reset-confirmation.png') })
  await page.locator('[data-confirm-dialog-confirm]').click()
  await page.waitForFunction(async () => (await window.oxlycDesktop.projects.readAsync('fixture-a')).payload.directorPromptArchive.length === 0)
  await page.waitForFunction(() => document.querySelector('.workbench-shell__body')?.getAttribute('aria-busy') === 'false')
  assert.equal(await page.getByRole('button', { name: /30.*秒/ }).count(), 0)
  const after = await page.evaluate(async () => await window.oxlycDesktop.projects.readAsync('fixture-a'))
  assert.deepEqual(after.payload.generationCanvas, before.payload.generationCanvas)
  const canvasContents = entries => entries.map(({ updatedAt, ...content }) => content)
  assert.deepEqual(canvasContents(after.payload.generationCanvases), canvasContents(before.payload.generationCanvases))
  assert.deepEqual(after.payload.workbenchDocument, before.payload.workbenchDocument)
  const otherAfter = await page.evaluate(async () => await window.oxlycDesktop.projects.readAsync('fixture-b'))
  assert.deepEqual(otherAfter.payload, otherBefore.payload)
  assert.equal(fs.readFileSync(exportedFile, 'utf8'), '已导出的提示词应保留')
  const count = project => sql('import sqlite3,sys,json\nconn=sqlite3.connect(sys.argv[1]);print(json.dumps(conn.execute("SELECT count(*) FROM tasks").fetchone()[0]));conn.close()', path.join(hermes, 'kanban', 'boards', boardId(project), 'kanban.db'))
  assert.equal(count('fixture-a'), 0); assert.equal(count('fixture-b'), 1)
  const remainingLedger = JSON.parse(fs.readFileSync(path.join(userData, 'prompt-export-ledger-v1.json'), 'utf8'))
  assert.deepEqual(remainingLedger.entries.map(entry => entry.projectId), ['fixture-b'])
  const projectFolder = path.join(temp, 'projects')
  const backupProject = fs.readdirSync(projectFolder, { recursive: true }).find(file => file.includes('task-reset-backups') && path.basename(file) === 'project.json')
  assert.ok(backupProject, 'automatic project backup exists')
  assert.equal(JSON.parse(fs.readFileSync(path.join(projectFolder, backupProject), 'utf8')).payload.directorPromptArchive.length, 1)
  const backupBoard = path.join(projectFolder, path.dirname(backupProject), 'kanban.db')
  assert.equal(sql('import sqlite3,sys,json\nconn=sqlite3.connect(sys.argv[1]);print(json.dumps(conn.execute("SELECT count(*) FROM tasks").fetchone()[0]));conn.close()', backupBoard), 1)
  await page.getByRole('button', { name: '画布', exact: true }).click()
  assert.equal(await page.getByRole('button', { name: '素材库', exact: true }).count(), 1)
  const stage = page.locator('.generation-canvas-v2__stage')
  await stage.waitFor({ state: 'visible' })
  const box = await stage.boundingBox()
  await stage.dblclick({ position: { x: box.width - 120, y: box.height - 160 } })
  await page.waitForFunction(() => document.querySelector('.generation-canvas-v2__canvas')?.style.transform.includes('scale(2)'))
  await stage.dblclick({ position: { x: box.width - 120, y: box.height - 160 } })
  await page.waitForFunction(() => document.querySelector('.generation-canvas-v2__canvas')?.style.transform.includes('scale(0.2)'))
  await page.reload()
  await page.getByRole('button', { name: '创作', exact: true }).click()
  await page.locator('.workbench-creation').waitFor({ state: 'visible' })
  assert.equal(await page.getByRole('button', { name: /30.*秒/ }).count(), 0)
  assert.equal((await page.evaluate(async () => await window.oxlycDesktop.projects.readAsync('fixture-a'))).payload.directorPromptArchive.length, 0)
  await page.evaluate(() => localStorage.setItem('oxlyc-color-scheme', 'dark'))
  await page.reload()
  await page.getByRole('button', { name: '创作', exact: true }).click()
  await page.locator('.workbench-creation').waitFor({ state: 'visible' })
  await page.screenshot({ path: path.join(output, 'creation-dark.png') })
  assert.notEqual(await page.locator('.workbench-editor').evaluate(element => getComputedStyle(element).backgroundColor), theme.bg)
  assert.deepEqual(errors, [])
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: true, isolatedUserData: temp, checks: ['confirmation cancellation', 'BOT running protection', 'real SQLite reset', 'backup', 'other project preservation', 'all canvases and source script preserved', 'export ledger cleared', 'creation and BOT project switching', 'light starfield', '200%/20% double click', 'reload persistence'], theme }, null, 2))
  console.log('PASS: full production Electron task reset, project switching, light starfield and double-click zoom. No renderer errors.')
} catch (error) {
  const page = await app.firstWindow().catch(() => null)
  if (page) { await page.screenshot({ path: path.join(output, 'failure.png') }); fs.writeFileSync(path.join(output, 'failure.txt'), await page.locator('body').innerText()) }
  throw error
} finally { await app.close() }
