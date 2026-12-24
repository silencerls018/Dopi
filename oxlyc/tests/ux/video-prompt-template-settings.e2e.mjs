// Production renderer/preload, isolated settings and project. No model generation.
/* global window, document, location */
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'

const require = createRequire(import.meta.url), root = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-prompt-template-settings-'))
const userData = path.join(temp, 'data'), output = path.join(root, '.artifacts/prompt-template-settings')
fs.mkdirSync(userData, { recursive: true }); fs.mkdirSync(output, { recursive: true })
// Text from earlier releases must stay editable without introducing automatic old headings.
const archived = ['第一部分：基础设定与本段起始状态', '镜头01 / Shot 01：抬眼', '运镜与焦点 / Camera Movement & Focus：手持。']
const prompt = [...archived, '开场接戏', '林岚站在桌前。', '素材与声音规则', '- 声音规则：只保留现场声。',
  '逐镜拍摄', '镜头01｜0–3秒', '- 转场：切入。', '- 表演：', '林岚抬眼。', '我的备注 / Notes：保持静止。',
  '- 画面：', '机位与角度：眼平。', '- 声光：', '窗外的风声。', '收尾接戏', '- 本段变化：无',
].join('\n')
// A customized tree has a new child, a removed default child, and independent fold / color choices.
const currentKey = 'oxlyc.video-prompt-sections.compact.v1'
const saved = [
  ['entry','开场接戏','blocking',null,true], ['assets','素材与声音规则','setup',null,true],
  ['audio-rule','声音规则','sound','assets'], ['shots','逐镜拍摄','overview',null], ['timed-shot','镜头','shot','shots'],
  ['scene-cut','转场','blocking','timed-shot'], ['performance','表演','action','timed-shot',true],
  ['my-note','我的备注 / Notes','custom','performance'], ['picture','画面','camera','timed-shot'],
  ['sound-light','声光','sound','timed-shot',true], ['exit','收尾接戏','blocking',null,true],
].map(([id,title,tone,parent,defaultCollapsed=false])=>({
  id:'prompt-section-'+id,title,tone,parentId:parent?'prompt-section-'+parent:null,
  color:id==='performance'?'#123456':'#315bb1',darkColor:'#abcdef',defaultCollapsed,
}))
const backup = JSON.stringify([{ ...saved[0], title:'历史自定义栏目' }])
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, `
const {app,BrowserWindow}=require('electron');app.setAppPath(${JSON.stringify(root)});
BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_,win)=>{win.hide();win.webContents.setBackgroundThrottling(false)});
require(${JSON.stringify(path.join(root, 'dist-electron/main.js'))});
`)
const env = { ...process.env, OXLYC_E2E:'1', OXLYC_E2E_ALLOW_MULTI_INSTANCE:'1', OXLYC_DISABLE_CAPABILITY_CORE:'1',
  OXLYC_ELECTRON_USER_DATA_DIR:userData, OXLYC_SETTINGS_DIR:userData, OXLYC_PROJECTS_DIR:path.join(temp,'projects'),
  HERMES_HOME:path.join(temp,'hermes'), OXLYC_HERMES_PYTHON:path.join(temp,'unconfigured-python.exe') }
delete env.ELECTRON_RUN_AS_NODE; delete env.VITE_DEV_SERVER_URL; delete env.OXLYC_DESKTOP_DEV
const app = await electron.launch({executablePath:require('electron'),args:[entry,`--user-data-dir=${userData}`],cwd:root,env})
let page
const errors = []
try {
  page=await app.firstWindow();page.setDefaultTimeout(20000)
  page.on('pageerror',error=>errors.push(error.message))
  await page.waitForFunction(() => Boolean(document.querySelector('#root button') && window.oxlycDesktop?.projects?.create))
  await page.evaluate(async ({prompt,backup,saved,currentKey})=>{
    localStorage.setItem('oxlyc:locale:v1','zh-CN');localStorage.setItem('oxlyc-color-scheme','dark')
    for(const key of ['oxlyc:splash:v1','oxlyc:journey-tour:v1','oxlyc:canvas-gesture-hint:v1'])localStorage.setItem(key,'seen')
    localStorage.setItem(currentKey,JSON.stringify(saved))
    localStorage.setItem('oxlyc.video-prompt-sections.v6',backup)
    const node={id:'template-node',kind:'video',categoryId:'shots',title:'当前模板验收',position:{x:220,y:200},size:{width:420,height:240},prompt,references:[],history:[],status:'idle',meta:{}}
    const owner={crewKey:'crew-abc',crewRunId:'run-1',crewSceneId:'scene-1'}
    const first={...node,id:'crew-first',title:'第01段 · 对话',position:{x:700,y:200},
      meta:{...owner,crewItemId:'unit:one',crewContinuity:{sequence:1,previousNodeId:null}}}
    node.meta={...owner,crewItemId:'unit:two',crewContinuity:{sequence:2,previousNodeId:first.id}}
    const retired={...node,id:'retired',title:'保留我的自定义标题',position:{x:220,y:540},
      meta:{...owner,crewItemId:'unit:retired',crewSuperseded:true}}
    const foreign={...node,id:'foreign',title:'其他制作',position:{x:700,y:540},
      meta:{...node.meta,crewKey:'different-production'}}
    await window.oxlycDesktop.projects.create({id:'prompt-template-settings',name:'模板栏目验收',version:2,payload:{generationCanvas:{nodes:[node,first,retired,foreign],edges:[],groups:[],selectedNodeIds:[node.id]}}})
    location.hash='/studio?projectId=prompt-template-settings'
  },{prompt,backup,saved,currentKey})
  await page.reload()
  const node=page.locator('[data-node-id="template-node"]');await node.waitFor();await node.click()
  const first=page.locator('[data-node-id="crew-first"]')
  assert.equal(await first.getByRole('button',{name:'接第 1 段',exact:true}).count(),0)
  assert.equal(await node.getByRole('button',{name:'接第 1 段',exact:true}).count(),1)
  await page.locator('[data-node-id="retired"]').getByText('已替换',{exact:true}).waitFor()
  assert.equal(await page.locator('[data-node-id="foreign"]').getByRole('button',{name:'接第 1 段',exact:true}).count(),0)
  await node.getByRole('button',{name:'接第 1 段',exact:true}).click()
  await page.waitForFunction(() => document.querySelector('[data-node-id="crew-first"]')?.getAttribute('data-selected')==='true')
  await node.click()
  await page.getByRole('button',{name:'设置',exact:true}).click()
  const settings=page.getByRole('dialog',{name:'设置',exact:true})
  const section=settings.getByRole('region',{name:'视频提示词栏目与折叠',exact:true})
  const checkSection=async()=>{
    await settings.getByRole('tab',{name:'通用',exact:true}).click()
    await section.waitFor()
    assert.equal(await section.locator('select,[role=combobox]').count(),0)
    assert.equal(await section.getByRole('textbox',{name:'修改「历史自定义栏目」',exact:true}).count(),0)
    await section.locator('h2').evaluate(el=>el.scrollIntoView({block:'start'}))
  }
  const roots=()=>section.locator('.prompt-sections__tree > .prompt-sections__node > .prompt-sections__row input').evaluateAll(inputs=>inputs.map(input=>input.value))
  const shotFields=()=>section.locator('[data-section-node="prompt-section-timed-shot"] > .prompt-sections__children > .prompt-sections__node > .prompt-sections__row input').evaluateAll(inputs=>inputs.map(input=>input.value))
  const checkBackup=async()=>assert.equal(await page.evaluate(()=>localStorage.getItem('oxlyc.video-prompt-sections.v6')),backup)
  await checkSection()
  const rootTitles=await roots(), shotChildren=await shotFields()
  assert.deepEqual(rootTitles,['开场接戏','素材与声音规则','逐镜拍摄','收尾接戏'])
  assert.deepEqual(shotChildren,['转场','表演','画面','声光'])
  assert.equal(await section.getByRole('textbox',{name:'修改「我的备注 / Notes」',exact:true}).count(),1)
  assert.equal(await section.getByRole('switch',{name:'「表演」默认展开',exact:true}).getAttribute('aria-checked'),'false')
  assert.deepEqual(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)),currentKey),saved)
  await checkBackup()
  await page.screenshot({path:path.join(output,'custom-settings.png')})
  await settings.getByLabel('关闭', { exact: true }).click()
  await node.click()
  const editor=node.locator('.ProseMirror').first();await editor.waitFor()
  const field=id=>editor.locator(`[data-prompt-section-rule="prompt-section-${id}"]`)
  const expanded=id=>field(id).locator('button').getAttribute('aria-expanded')
  for(const line of archived){
    const original=editor.getByText(line,{exact:true})
    assert.equal(await original.isVisible(),true)
    assert.equal(await original.locator('button').count(),0)
  }
  assert.equal(await expanded('performance'),'false')
  assert.equal(await field('my-note').isVisible(),false)
  await field('performance').locator('button').click()
  assert.equal(await field('my-note').isVisible(),true)
  assert.equal(await field('my-note').locator('.video-prompt-heading__label').innerText(),'我的备注 / Notes')
  assert.equal(await field('performance').evaluate(el=>el.style.getPropertyValue('--video-prompt-color-light').trim()),'#123456')
  await field('timed-shot').locator('button').click()
  assert.equal(await field('performance').isVisible(),false)
  assert.equal(await field('exit').isVisible(),true)
  await field('timed-shot').locator('button').click()
  // An edited default refreshes the live editor and survives a restart of the renderer.
  await page.getByRole('button',{name:'设置',exact:true}).click()
  await checkSection()
  await section.getByRole('switch',{name:'「画面」默认展开',exact:true}).click()
  await settings.getByLabel('关闭', { exact: true }).click()
  assert.equal(await expanded('picture'),'false')
  assert.equal(await expanded('performance'),'true')
  await page.reload();await node.waitFor();await node.click();await editor.waitFor()
  assert.equal(await expanded('picture'),'false')
  assert.equal(await expanded('performance'),'false')
  assert.ok((await editor.textContent()).includes('机位与角度'))
  for(const line of archived) assert.ok((await editor.textContent()).includes(line))
  assert.deepEqual(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)),currentKey),
    saved.map(rule=>rule.id==='prompt-section-picture'?{...rule,defaultCollapsed:true}:rule))
  await checkBackup()
  // A profile with only obsolete settings starts on current defaults without importing those settings.
  await page.evaluate(key=>localStorage.removeItem(key),currentKey)
  await page.reload();await node.waitFor()
  await page.getByRole('button',{name:'设置',exact:true}).click()
  await checkSection()
  assert.deepEqual(await roots(),rootTitles)
  assert.deepEqual(await shotFields(),['转场','首帧素材','表演','画面','声光'])
  assert.equal(await section.locator('[data-section-node]').count(),11)
  assert.equal(await section.getByRole('switch',{name:'「表演」默认展开',exact:true}).getAttribute('aria-checked'),'true')
  assert.equal(await section.getByRole('switch',{name:'「画面」默认展开',exact:true}).getAttribute('aria-checked'),'false')
  await checkBackup()
  await section.screenshot({path:path.join(output,'compact-settings.png')})
  assert.deepEqual(errors,[])
  fs.writeFileSync(path.join(output,'result.json'),JSON.stringify({passed:true,productionElectron:true,compactRootTitles:rootTitles,oldSettingsBackupPreserved:true,customPreferencesPreserved:true,foldingAndReload:true,crewPredecessorFocused:true,crossProductionLinkHidden:true,retiredTitlePreserved:true,noGeneration:true,shotChildren},null,2))
  console.log('PASS: current tree only, archived text untouched, custom preferences, editor folding, previous segment navigation and retired-node status.')
} catch(error) {
  if(page){await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});fs.writeFileSync(path.join(output,'failure.txt'),await page.locator('body').innerText().catch(()=>''))}
  throw error
} finally {await app.close()}
