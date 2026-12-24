/* global document, window, location, getComputedStyle */
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'

const require = createRequire(import.meta.url)
const root = process.cwd()
const template = (await fs.readFile(path.join(root, 'resources/film-crew-profiles-v2/profiles/cinematographer/skills/cinematography/references/prompt-template-body.md'), 'utf8')).replace(/\r\n/g, '\n')
const body = template.slice(template.indexOf('\n开场接戏\n') + 1)
const first = body.slice(body.indexOf('镜头01｜'), body.indexOf('\n收尾接戏')).trim()
const pixverseSchema = { modelKey: 'pixverse-v5.5', modelName: 'Pixverse V5.5', modality: 'video', baseType: 57,
  properties: { duration: { displayName: '生成时长', originalField: 'duration', component: 'singleButton',
    enum: [5, 8, 10].map(value => ({ value, displayName: value + 's' })), default: 5 } },
  config: { settings: { text2video: ['duration'] }, generateTypes: { text: 39, image: 40 } } }
const prompt = body.replace('\n收尾接戏', '\n' + first.replace('镜头01｜0–3秒', '镜头02｜3–8秒')
  .replace('- 表演：\n', '- 表演：\n林夏抬眼。\n') + '\n\n收尾接戏')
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
 if(channel==='oxlyc:model-catalog:models:list-async')return !args[1]?.kind||args[1].kind==='video'?[{modelKey:'pixverse-v5.5',vendorKey:'libtv-live',kind:'video',enabled:true,labelZh:'Pixverse V5.5',meta:{libtvSchema:${JSON.stringify(pixverseSchema)}}}]:[];
 if(channel==='oxlyc:model-catalog:vendors:list-async')return [{key:'libtv-live',name:'本地测试目录',enabled:true,authType:'none'}];
 if(channel==='oxlyc:model-catalog:health-async')return {ok:true,issues:[],byKind:[],counts:{}};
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
  await page.waitForFunction(() => Boolean(document.querySelector('#root button') && window.oxlycDesktop?.projects?.create))
  console.log('Production Electron loaded')
  await page.evaluate(async prompt => {
    localStorage.setItem('oxlyc:locale:v1','zh-CN')
    for (const key of ['oxlyc:splash:v1','oxlyc:journey-tour:v1','oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    const node = { id: 'compact-video', kind: 'video', categoryId: 'shots', title: '折叠验收', position: { x: 220, y: 200 },
      size: { width: 420, height: 240 }, prompt, references: [], history: [], status: 'idle', meta: { duration: 8, crewKey: 'folding', crewItemId: 'unit:G1', crewSourcePrompt: prompt } }
    await window.oxlycDesktop.projects.create({ id: 'compact-folding', name: '折叠验收', version: 2, payload: {
      generationCanvas: { nodes: [node], edges: [], groups: [], selectedNodeIds: [node.id] },
    } })
    location.hash = '/studio?projectId=compact-folding'
  }, prompt)
  await page.reload()
  const node = page.locator('[data-node-id="compact-video"]')
  await node.waitFor()
  await node.click()
  await node.locator('[data-inline-summary]').filter({ hasText: /8\s*(?:s|秒)/i }).first().waitFor()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  const settings = page.getByRole('dialog', { name: '设置', exact: true })
  await settings.getByRole('tab', { name: '通用', exact: true }).click()
  await settings.getByRole('heading', { name: '视频提示词栏目与折叠', exact: true }).waitFor()
  await fs.mkdir(path.join(root, '.artifacts/video-prompt-sections'), { recursive: true })
  await page.screenshot({ path: path.join(root, '.artifacts/video-prompt-sections/production-settings.png') })
  await settings.getByRole('textbox', { name: '修改「表演」', exact: true }).click()
  await settings.getByRole('button', { name: '改颜色', exact: true }).click()
  await settings.getByLabel('自选颜色').fill('#123456')
  const defaultSwitch = settings.getByRole('switch', { name: '「表演」默认展开', exact: true })
  assert.equal(await defaultSwitch.getAttribute('aria-checked'), 'true')
  await defaultSwitch.click()
  assert.equal(await defaultSwitch.getAttribute('aria-checked'), 'false')
  assert.equal(await defaultSwitch.innerText(), '默认收起')
  await page.screenshot({ path: path.join(root, '.artifacts/video-prompt-sections/production-default-fold.png') })
  await settings.getByRole('button', { name: '为「表演」添加子栏目', exact: true }).click()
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
  assert.equal(await settings.locator('.prompt-sections select, .prompt-sections [role="combobox"]').count(), 0)
  assert.equal(await settings.getByRole('heading', { name: '视频提示词栏目与折叠', exact: true }).count(), 1)
  const settingsGeometry = await settings.evaluate(element => ({ width: element.clientWidth, scrollWidth: element.scrollWidth }))
  assert.ok(settingsGeometry.scrollWidth <= settingsGeometry.width + 2)
  await settings.getByLabel('关闭', { exact: true }).click()
  console.log('Production settings customization and nested folding passed')
  await node.click()
  const composer = node.locator('.generation-canvas-v2-node__composer')
  const editor = node.locator('.ProseMirror').first()
  await editor.waitFor()
  assert.equal(await editor.locator('[data-video-prompt-heading="action"]').count(), 2)
  assert.deepEqual(await editor.locator('[data-video-prompt-heading="action"] button').evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-expanded'))), ['false', 'false'])
  await editor.locator('[data-video-prompt-heading="action"] button').first().click()
  assert.equal(await editor.locator('[data-video-prompt-heading="action"] button').first().getAttribute('aria-expanded'), 'true')
  const isDark = await page.evaluate(() => document.documentElement.dataset.mantineColorScheme === 'dark')
  const color = await editor.locator('[data-video-prompt-heading="action"] .video-prompt-heading__label').first().evaluate(node => getComputedStyle(node).color)
  assert.equal(color, isDark ? 'rgb(118, 137, 157)' : 'rgb(18, 52, 86)')
  await editor.locator('[data-video-prompt-heading="shot"] button').first().click()
  assert.equal(await editor.locator('[data-video-prompt-heading="action"]').first().isVisible(), false)
  await composer.getByRole('button', { name: '放大编辑', exact: true }).press('Enter')
  const expanded = page.getByRole('dialog', { name: '放大的提示词编辑框' })
  await expanded.waitFor()
  const expandedEditor = expanded.locator('.ProseMirror')
  const closing = expandedEditor.locator('[data-prompt-section-rule="prompt-section-exit"] button')
  const changes = expandedEditor.locator('p').filter({ hasText: /^- 本段变化：/u })
  assert.equal(await changes.count(), 1)
  assert.equal(await changes.locator('button').count(), 0)
  assert.equal(await changes.isVisible(), false)
  await closing.click()
  assert.equal(await changes.isVisible(), true)
  await closing.click()
  assert.equal(await changes.isVisible(), false)
  assert.equal(await expandedEditor.locator('[data-video-prompt-heading="action"]').count(), 2)
  assert.deepEqual(await expandedEditor.locator('[data-video-prompt-heading="action"] button').evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-expanded'))), ['false', 'false'])
  const shot = expandedEditor.locator('[data-video-prompt-heading="shot"]').first()
  await shot.locator('button').click()
  assert.equal(await expandedEditor.locator('[data-video-prompt-heading="action"]').first().isVisible(), false)
  assert.ok((await expandedEditor.textContent()).includes('林夏抬眼'))
  const geometry = await expanded.evaluate(element => ({ width: element.clientWidth, scrollWidth: element.scrollWidth }))
  assert.ok(geometry.scrollWidth <= geometry.width + 2)
  await fs.writeFile(path.join(root, '.artifacts/video-prompt-sections/production-result.json'), JSON.stringify({ passed: true, productionBuild: true, isolatedProject: true, pixverseNodeDurationSeconds: 8, canvasVideoEditor: true, expandedEditor: true, settings: true, customSubsection: true, liveModelCall: false }, null, 2))
  console.log('PASS: production Electron, isolated project, video node and expanded editor use colored folding; full text preserved')
} catch (error) {
  console.error(error)
  if (app) for (const page of app.windows()) console.error('Window:', page.url(), (await page.locator('body').innerText().catch(() => '')).slice(0, 2600))
  process.exitCode = 1
} finally { if (app) await app.close() }
