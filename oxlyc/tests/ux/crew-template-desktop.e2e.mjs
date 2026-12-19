// Real production Electron startup and managed template provisioning, isolated data.
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'

const require = createRequire(import.meta.url)
const root = process.cwd()
const python = process.env.OXLYC_HERMES_PYTHON
assert.ok(python && fs.existsSync(python), 'Configure the bundled Hermes Python for managed profile preflight')
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-crew-template-'))
const userData = path.join(temporary, 'user-data')
const hermes = path.join(temporary, 'hermes')
const output = path.join(root, '.artifacts/crew-template-desktop')
fs.mkdirSync(userData, { recursive: true })
fs.mkdirSync(output, { recursive: true })
const plugin = path.join(root, 'resources/hermes-plugins/oxlyc-project-board')
const rendered = spawnSync(python, ['-c', [
  'import sys,json', 'sys.path.insert(0,sys.argv[1])',
  'from test_crew_template import fixture,render', 'v=fixture()', 'p=render(v)',
  'json.dump({"schema":"final-video-prompts/v3","script_title":"门口","first_actor":"男子","staging_assets":[],',
  '"shots":[{"shot_id":"cut_01","duration_seconds":7,"audible_speaker":"男子"}],',
  '"variants":{"30s":[{"unit_id":"30s-001","shot_ids":["cut_01"],"duration_seconds":7,"audible_speakers":["男子"],"prompt":p}]}},sys.stdout,ensure_ascii=False)',
].join('\n'), plugin], { encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } })
assert.equal(rendered.status, 0, rendered.stderr)
const finalFile = path.join(temporary, 'final.json')
fs.writeFileSync(finalFile, rendered.stdout)
fs.writeFileSync(path.join(output, 'example-prompt.md'), JSON.parse(rendered.stdout).variants['30s'][0].prompt)
const entry = path.join(temporary, 'main.cjs')
fs.writeFileSync(entry, `
const {app,BrowserWindow,ipcMain}=require('electron');
app.setAppPath(${JSON.stringify(root)});
BrowserWindow.prototype.show=function(){};
app.on('browser-window-created',(_event,win)=>win.hide());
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
global.__crewTemplateProbe=async()=>{
 await require(${JSON.stringify(path.join(root, 'dist-electron/desktopStartupReadiness.js'))}).waitForDesktopStartup();
 const fs=require('node:fs');
 const {parseFinalVideoPromptPackage}=require(${JSON.stringify(path.join(root, 'dist-electron/kanban/videoPromptPackage.js'))});
 const {parseSwsPromptLayout}=require(${JSON.stringify(path.join(root, 'dist-electron/kanban/swsPromptLayout.js'))});
 const source=fs.readFileSync(${JSON.stringify(finalFile)},'utf8');
 const assets=[{asset_id:'scene',name:'门口场景',reference_tag:'@门口场景',asset_type:'scene',shot_ids:['cut_01']},
 {asset_id:'actor',name:'男子',reference_tag:'@男子',asset_type:'character',shot_ids:['cut_01']}];
 const issues=[];const result=parseFinalVideoPromptPackage(source,issues,'desktop-probe',assets);
 return {issues,schema:parseSwsPromptLayout(result?.variants['30s'][0]?.prompt||'')?.template,
 prompt:result?.variants['30s'][0]?.prompt};
};
require(${JSON.stringify(path.join(root, 'dist-electron/main.js'))});
`)
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1',
  OXLYC_DISABLE_CAPABILITY_CORE: '1', OXLYC_ELECTRON_USER_DATA_DIR: userData,
  OXLYC_SETTINGS_DIR: userData, OXLYC_PROJECTS_DIR: path.join(temporary, 'projects'), HERMES_HOME: hermes }
delete env.VITE_DEV_SERVER_URL
delete env.OXLYC_DESKTOP_DEV
let app
try {
  app = await electron.launch({ executablePath: require('electron'), args: [entry, `--user-data-dir=${userData}`], cwd: root, env })
  const page = await app.firstWindow()
  page.setDefaultTimeout(20000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.waitForLoadState('domcontentloaded')
  await page.waitForFunction(() => Boolean(window.oxlycDesktop?.projects))
  const created = await page.evaluate(() => window.oxlycDesktop.projects.create({ name: '模板隔离启动验证' }))
  assert.ok(created, 'Real project IPC responds')
  await page.locator('.oxlyc-library-heading__title').waitFor()
  // The window can show the library before the background role setup has finished.
  const probe = await app.evaluate(() => global.__crewTemplateProbe())
  const roles = { 'film-director': 'film-directing', cinematographer: 'cinematography', gaffer: 'acting-direction', 'production-designer': 'production-design' }
  const documents = ['prompt-template-responsibilities.md', 'prompt-template-body.md', 'prompt-template-decisions.md']
  for (const [role, skill] of Object.entries(roles)) {
    const runtime = path.join(hermes, 'profiles', role)
    const source = path.join(root, 'resources/film-crew-profiles-v2/profiles', role)
    for (const file of ['SOUL.md', `skills/${skill}/SKILL.md`, `skills/${skill}/references/handoff-contract.md`]) {
      assert.equal(fs.readFileSync(path.join(runtime, file), 'utf8'), fs.readFileSync(path.join(source, file), 'utf8'))
    }
    for (const name of documents) {
      const relative = `skills/${skill}/references/${name}`
      assert.equal(fs.readFileSync(path.join(runtime, relative), 'utf8'), fs.readFileSync(path.join(source, relative), 'utf8'))
    }
    assert.equal(fs.existsSync(path.join(runtime, 'plugins/oxlyc-project-board')), false, role + ' must not install retired workflow hooks')
  }
  assert.deepEqual(probe.issues.filter(issue=>issue.severity!=='warning'), [])
  assert.equal(probe.schema, 'video-prompt-template/v2')
  assert.equal(probe.prompt, JSON.parse(rendered.stdout).variants['30s'][0].prompt)
  assert.deepEqual(errors, [])
  await page.screenshot({ path: path.join(output, 'desktop-startup.png') })
  const result = { passed: true, productionStartup: true, isolatedProjectIpc: true, fourRoleSourceCopies: true,
    threeDocumentsMatch: true, retiredPluginAbsent: true, actualPythonOutputAcceptedByBuiltElectron: true,
    liveModelCreation: false, liveCanvasDelivery: false, screenshot: path.join(output, 'desktop-startup.png') }
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify(result, null, 2))
  console.log(JSON.stringify(result))
} finally { if (app) await app.close() }
