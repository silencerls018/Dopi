// Production renderer/preload, isolated settings and project. No model generation.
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
const source = fs.readFileSync(path.join(root, 'resources/film-crew-profiles-v2/profiles/cinematographer/skills/cinematography/references/prompt-template-body.md'), 'utf8')
const prompt = source.slice(source.indexOf('\n第一部分：') + 1).split('\n镜头02 / Shot 02')[0].trim()
const oldRows = [
  ['第一部分：基础设定与本段起始状态','part',null], ['第二部分：逐镜描述','part',null], ['镜头','shot',1],
  ['分镜顺场','overview',0], ['场景与角色设定','setup',0], ['现场气氛与环境活动','atmosphere',0],
  ['场面调度基准与本段起始状态','blocking',0], ['声音设计','sound',0], ['运镜与焦点','lens',2],
  ['落幅画面','camera',2], ['起幅画面','composition',2], ['动作与表演','action',2], ['声音细节','detail',2], ['灯光设计','lighting',2],
]
const saved = oldRows.map(([title,tone,parent],index)=>({id:`prompt-section-${index}`,title,tone,parentId:parent===null?null:`prompt-section-${parent}`,color:'#315bb1',darkColor:'#9ebcff',defaultCollapsed:index===8}))
saved[8].color='#123456'; saved[8].darkColor='#abcdef'
saved.push(...[['lens-depth','镜头类型'],['focus','焦点调度']].map(([id,title])=>({id:`prompt-section-${id}`,title,tone:'custom',parentId:'prompt-section-8',color:'#654bb1',darkColor:'#b9a7f0',defaultCollapsed:false})))
saved.push({id:'my-note',title:'我的备注',tone:'custom',parentId:'prompt-section-8',color:'#654321',darkColor:'#abcdef',defaultCollapsed:false})
const backup = JSON.stringify(saved), entry = path.join(temp, 'main.cjs')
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
  await page.waitForLoadState('domcontentloaded')
  await page.evaluate(({prompt,backup})=>{
    localStorage.setItem('oxlyc:locale:v1','zh-CN');localStorage.setItem('oxlyc-color-scheme','dark')
    for(const key of ['oxlyc:splash:v1','oxlyc:journey-tour:v1','oxlyc:canvas-gesture-hint:v1'])localStorage.setItem(key,'seen')
    localStorage.removeItem('oxlyc.video-prompt-sections.v4');localStorage.setItem('oxlyc.video-prompt-sections.v3',backup)
    const node={id:'template-node',kind:'video',categoryId:'shots',title:'当前模板验收',position:{x:220,y:200},size:{width:420,height:240},prompt,references:[],history:[],status:'idle',meta:{}}
    window.oxlycDesktop.projects.create({id:'prompt-template-settings',name:'模板栏目验收',version:2,payload:{generationCanvas:{nodes:[node],edges:[],groups:[],selectedNodeIds:[node.id]}}})
    location.hash='/studio?projectId=prompt-template-settings'
  },{prompt,backup})
  await page.reload()
  const node=page.locator('[data-node-id="template-node"]');await node.waitFor();await node.click()
  await page.getByRole('button',{name:'设置',exact:true}).click()
  let settings=page.getByRole('dialog',{name:'设置',exact:true})
  await settings.getByRole('tab',{name:'通用',exact:true}).click()
  let section=settings.getByRole('region',{name:'视频提示词栏目与折叠',exact:true})
  await section.waitFor()
  const shotChildren = await section.locator('[data-section-node="prompt-section-2"] > .prompt-sections__children > .prompt-sections__node > .prompt-sections__row input').evaluateAll(inputs=>inputs.map(input=>input.value))
  assert.deepEqual(shotChildren,['起幅画面','动作与表演','运镜与焦点','落幅画面','声音细节','灯光设计'])
  for(const title of ['机位与角度','景别与构图','空间层次','前景','中间层','背景','起始状态','摄影机运动与变焦','结束构图与状态','拟音/声画关系','基础布光','光影变化','我的备注']) {
    assert.equal(await section.getByRole('textbox',{name:`修改「${title}」`,exact:true}).count(),1,title)
  }
  assert.equal(await section.getByRole('switch',{name:'「运镜与焦点」默认展开',exact:true}).getAttribute('aria-checked'),'false')
  const stored=await page.evaluate(()=>JSON.parse(localStorage.getItem('oxlyc.video-prompt-sections.v4')))
  assert.equal(stored.find(rule=>rule.id==='prompt-section-8').color,'#123456')
  assert.equal(await page.evaluate(()=>localStorage.getItem('oxlyc.video-prompt-sections.v3')),backup)
  await section.getByRole('textbox',{name:'修改「起幅画面」',exact:true}).scrollIntoViewIfNeeded()
  await page.screenshot({path:path.join(output,'settings.png')})
  await settings.getByRole('button',{name:'关闭',exact:true}).click()
  await node.click()
  const editor=node.locator('.ProseMirror').first();await editor.waitFor()
  const field=id=>editor.locator(`[data-prompt-section-rule="prompt-section-${id}"]`)
  assert.equal(await field('8').locator('button').getAttribute('aria-expanded'),'false')
  assert.equal(await field('movement').isVisible(),false)
  await field('8').locator('button').click()
  assert.equal(await field('movement').isVisible(),true)
  await field('spatial-layers').locator('button').click()
  assert.equal(await field('foreground').isVisible(),false)
  assert.equal(await field('opening-state').isVisible(),true)
  assert.equal(await field('11').isVisible(),true)
  // A saved per-field default updates the live editor and survives a reload.
  await page.getByRole('button',{name:'设置',exact:true}).click()
  settings=page.getByRole('dialog',{name:'设置',exact:true});section=settings.getByRole('region',{name:'视频提示词栏目与折叠',exact:true})
  await settings.getByRole('tab',{name:'通用',exact:true}).click()
  await section.getByRole('switch',{name:'「起幅画面」默认展开',exact:true}).click()
  await settings.getByRole('button',{name:'关闭',exact:true}).click()
  assert.equal(await field('10').locator('button').getAttribute('aria-expanded'),'false')
  assert.equal(await field('11').isVisible(),true)
  await page.reload();await node.waitFor();await node.click();await editor.waitFor()
  assert.equal(await field('10').locator('button').getAttribute('aria-expanded'),'false')
  assert.equal(await field('8').locator('button').getAttribute('aria-expanded'),'false')
  assert.ok((await editor.textContent()).includes('机位与角度'))
  assert.ok((await editor.textContent()).includes('摄影机运动与变焦'))
  assert.equal(await page.evaluate(()=>localStorage.getItem('oxlyc.video-prompt-sections.v3')),backup)
  assert.deepEqual(errors,[])
  fs.writeFileSync(path.join(output,'result.json'),JSON.stringify({passed:true,productionElectron:true,template: 'managed prompt-template-body.md',oldSettingsBackupPreserved:true,customPreferencesPreserved:true,foldingAndReload:true,noGeneration:true,shotChildren},null,2))
  console.log('PASS: template order/hierarchy, automatic migration, backup/custom preferences, live editor folding and reload.')
} catch(error) {
  if(page){await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});fs.writeFileSync(path.join(output,'failure.txt'),await page.locator('body').innerText().catch(()=>''))}
  throw error
} finally {await app.close()}
