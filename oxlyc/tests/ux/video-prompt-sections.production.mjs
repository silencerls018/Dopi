import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'

const require = createRequire(import.meta.url)
const root = process.cwd()
const { videoTemplateV2Prompt } = require(path.join(root, 'dist-electron/kanban/videoPromptTemplateV2Fixtures.js'))
const isolated = await fs.mkdtemp(path.join(os.tmpdir(), 'oxlyc-prompt-production-'))
const userData = path.join(isolated, 'user-data')
const entry = path.join(isolated, 'main.cjs')
await fs.writeFile(entry, `
const {app,BrowserWindow,ipcMain}=require('electron');
app.setAppPath(${JSON.stringify(root)});
BrowserWindow.prototype.show=function(){};
app.on('browser-window-created',(_event,win)=>{win.webContents.setBackgroundThrottling(false);win.hide()});
const handle=ipcMain.handle.bind(ipcMain);
ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{
 if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};
 if(channel==='oxlyc:bots:desktop'&&args[1]?.kind!=='work-state'){
  const request=args[1];if(request.kind==='prepare')return{profile:'oxlyc',storage:{'group-chats':{}}};
  if(request.method==='profiles.list')return{profiles:[],bot_mode_protocol:true};
  if(request.method==='profiles.sessions'||request.method==='session.list')return{sessions:[]};return{};
 }
 return listener(...args);
});
require(${JSON.stringify(path.join(root, 'dist-electron/main.js'))});
`)
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: userData, OXLYC_SETTINGS_DIR: userData, OXLYC_PROJECTS_DIR: path.join(isolated, 'projects'), HERMES_HOME: path.join(isolated, 'hermes') }
delete env.VITE_DEV_SERVER_URL
delete env.OXLYC_DESKTOP_DEV
let app
try {
  app = await electron.launch({ executablePath: require('electron'), args: [entry, `--user-data-dir=${userData}`], cwd: root, env, timeout: 30000 })
  let page = await app.firstWindow({ timeout: 30000 })
  page.setDefaultTimeout(20000)
  await page.waitForLoadState('domcontentloaded')
  console.log('Production Electron loaded')
  await page.getByRole('button', { name: /新建空白项目/ }).press('Enter')
  await page.getByRole('button', { name: '跳过', exact: true }).click()
  await page.waitForURL(/projectId=/)
  page = app.windows().find(window => /projectId=/.test(window.url())) ?? page
  page.setDefaultTimeout(20000)
  console.log('Project page', page.url())
  await page.getByRole('button', { name: '设置', exact: true }).click()
  const settings = page.getByRole('dialog', { name: '设置', exact: true })
  await settings.getByRole('tab', { name: '通用', exact: true }).click()
  await settings.getByRole('heading', { name: '视频提示词栏目与折叠', exact: true }).waitFor()
  await fs.mkdir(path.join(root, '.artifacts/video-prompt-sections'), { recursive: true })
  await page.screenshot({ path: path.join(root, '.artifacts/video-prompt-sections/production-settings.png') })
  await settings.getByRole('textbox', { name: '修改「焦段与焦点」', exact: true }).click()
  await settings.getByRole('button', { name: '改颜色', exact: true }).click()
  await settings.getByLabel('自选颜色').fill('#123456')
  const defaultSwitch = settings.getByRole('switch', { name: '「焦段与焦点」默认展开', exact: true })
  assert.equal(await defaultSwitch.getAttribute('aria-checked'), 'true')
  await defaultSwitch.click()
  assert.equal(await defaultSwitch.getAttribute('aria-checked'), 'false')
  assert.equal(await defaultSwitch.innerText(), '默认收起')
  await page.screenshot({ path: path.join(root, '.artifacts/video-prompt-sections/production-default-fold.png') })
  await settings.getByRole('button', { name: '为「焦段与焦点」添加子栏目', exact: true }).click()
  await settings.getByPlaceholder('输入栏目标题').fill('自定义细节')
  await settings.getByPlaceholder('输入栏目标题').press('Enter')
  await settings.getByRole('button', { name: '为「自定义细节」添加子栏目', exact: true }).click()
  await settings.getByPlaceholder('输入栏目标题').fill('取消这次添加')
  await settings.getByPlaceholder('输入栏目标题').press('Escape')
  assert.equal(await settings.isVisible(), true)
  assert.equal(await settings.getByPlaceholder('输入栏目标题').count(), 0)
  await settings.getByRole('button', { name: '为「自定义细节」添加子栏目', exact: true }).click()
  await settings.getByPlaceholder('输入栏目标题').fill('更深细节')
  await settings.getByPlaceholder('输入栏目标题').press('Enter')
  await settings.getByRole('button', { name: '收起「自定义细节」', exact: true }).click()
  assert.equal(await settings.getByRole('textbox', { name: '修改「更深细节」', exact: true }).count(), 0)
  await settings.getByRole('button', { name: '展开「自定义细节」', exact: true }).click()
  assert.equal(await settings.getByRole('textbox', { name: '修改「更深细节」', exact: true }).count(), 1)
  assert.equal(await settings.getByText('旧版模板栏目', { exact: true }).count(), 0)
  assert.equal(await settings.getByRole('heading', { name: '视频提示词栏目与折叠', exact: true }).count(), 1)
  const settingsGeometry = await settings.evaluate(element => ({ width: element.clientWidth, scrollWidth: element.scrollWidth }))
  assert.ok(settingsGeometry.scrollWidth <= settingsGeometry.width + 2)
  await settings.getByRole('button', { name: '关闭', exact: true }).click()
  console.log('Production settings customization and nested folding passed')
  await page.getByRole('button', { name: '画布', exact: true }).click()
  const add = page.getByRole('menuitem', { name: '添加视频节点', exact: false }).first()
  const stage = page.locator('.generation-canvas-v2__stage')
  await stage.waitFor()
  const point = await stage.evaluate(element => ({ x: Math.round(element.clientWidth * .8), y: Math.round(element.clientHeight * .4) }))
  await stage.click({ button: 'right', position: point })
  await add.click()
  const composer = page.locator('.generation-canvas-v2-node__composer').last()
  const editor = composer.locator('.ProseMirror').first()
  await editor.waitFor()
  await editor.fill(videoTemplateV2Prompt())
  assert.equal(await editor.locator('[data-video-prompt-heading="lens"]').count(), 2)
  assert.deepEqual(await editor.locator('[data-video-prompt-heading="lens"] button').evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-expanded'))), ['false', 'false'])
  await editor.locator('[data-video-prompt-heading="lens"] button').first().click()
  assert.equal(await editor.locator('[data-video-prompt-heading="lens"] button').first().getAttribute('aria-expanded'), 'true')
  const isDark = await page.evaluate(() => document.documentElement.dataset.mantineColorScheme === 'dark')
  const color = await editor.locator('[data-video-prompt-heading="lens"] .video-prompt-heading__label').first().evaluate(node => getComputedStyle(node).color)
  assert.equal(color, isDark ? 'rgb(118, 137, 157)' : 'rgb(18, 52, 86)')
  await editor.locator('[data-video-prompt-heading="shot"] button').first().click()
  assert.equal(await editor.locator('[data-video-prompt-heading="lens"]').first().isVisible(), false)
  await composer.getByRole('button', { name: '放大编辑', exact: true }).press('Enter')
  const expanded = page.getByRole('dialog', { name: '放大的提示词编辑框' })
  await expanded.waitFor()
  const expandedEditor = expanded.locator('.ProseMirror')
  assert.equal(await expandedEditor.locator('[data-video-prompt-heading="lens"]').count(), 2)
  assert.deepEqual(await expandedEditor.locator('[data-video-prompt-heading="lens"] button').evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-expanded'))), ['false', 'false'])
  const shot = expandedEditor.locator('[data-video-prompt-heading="shot"]').first()
  await shot.locator('button').click()
  assert.equal(await expandedEditor.locator('[data-video-prompt-heading="lens"]').first().isVisible(), false)
  assert.ok((await expandedEditor.textContent()).includes('林夏抬眼'))
  const geometry = await expanded.evaluate(element => ({ width: element.clientWidth, scrollWidth: element.scrollWidth }))
  assert.ok(geometry.scrollWidth <= geometry.width + 2)
  await fs.writeFile(path.join(root, '.artifacts/video-prompt-sections/production-result.json'), JSON.stringify({ passed: true, productionBuild: true, isolatedProject: true, canvasVideoEditor: true, expandedEditor: true, settings: true, customSubsection: true, liveModelCall: false }, null, 2))
  console.log('PASS: production Electron, isolated project, video node and expanded editor use colored folding; full text preserved')
} catch (error) {
  console.error(error)
  if (app) for (const page of app.windows()) console.error('Window:', page.url(), (await page.locator('body').innerText().catch(() => '')).slice(0, 2600))
  process.exitCode = 1
} finally { if (app) await app.close() }
