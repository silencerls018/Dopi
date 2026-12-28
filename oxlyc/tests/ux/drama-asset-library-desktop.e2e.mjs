import assert from 'node:assert/strict'
import { createNextCanvasScene, currentSceneName } from './helpers/canvasScenes.mjs'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync, readFileSync, unlinkSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright'
import { unzipSync, zipSync } from 'fflate'
import { scenePayload, verifyAnalysisResume, verifyConversationHandoff } from './drama-analysis-handoff.mjs'
import { installCanvasCardFixture, verifyCanvasAutoCards } from './drama-canvas-auto-cards.mjs'
import { verifyCharacterWardrobe, verifyFilteredAssetList } from './drama-asset-board.mjs'
import { verifyLibraryCloseLifecycle, verifyLibraryReturn, verifyLibraryToolbar, verifyLibraryTopSelection, verifyLibraryWindow } from './drama-library-window.mjs'
import { verifyAssetGallery } from './drama-inspector-gallery.mjs'
import { seedLegacyDramaOriginals, verifyNamedDramaOriginals } from './drama-named-originals.mjs'
import { imageParameterModels, verifyLibraryImageParameters } from './drama-generation-parameters.mjs'
import { verifyDramaTurnaround } from './drama-turnaround.mjs'
import { verifyBatchReferences } from './drama-batch-references.mjs'
import { seedOutfitCanvas, verifyOutfitReferences } from './drama-outfit-references.mjs'
import { seedPromptReferences, verifyPromptReferences } from './drama-prompt-reference-previews.mjs'
import { verifyWritingCards } from './drama-writing-cards.mjs'
import { fixtureWritingPreview, verifyWritingConfirmation } from './drama-prompt-confirmation.mjs'
import { installCloseFixture, verifyGenerationClose } from './drama-generation-close.mjs'
import { installResumeFixture, verifyGenerationResume } from './drama-generation-resume.mjs'
import { installRegenerationFixture, verifyRegeneration } from './drama-regenerate-prompt.mjs'
import { installHermesWritingFixture, verifyHermesWriting } from './drama-hermes-writing.mjs'
import { verifyScriptImport } from './drama-script-import.mjs'
import { localBreakdownStream, verifyBreakdownAssetResume, verifyBreakdownProgress } from './drama-breakdown-progress.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const temp = mkdtempSync(path.join(os.tmpdir(), 'dopi-drama-ui-'))
const userData = path.join(temp, 'user')
const entry = path.join(temp, 'main.cjs')
const checkAssetResume = process.argv.includes('--breakdown-asset-resume')
const checkCategorySource = process.argv.includes('--category-source')
const checkVideoCardSwitch = checkCategorySource || process.argv.includes('--video-card-switch')
const checkManualAsset = process.argv.includes('--manual-asset')
const checkCanvasAutoCards = process.argv.includes('--canvas-auto-cards')
const checkLookDraft = process.argv.includes('--look-draft')
const checkPortraitStudio = process.argv.includes('--portrait-studio')
const checkRegeneration = process.argv.includes('--regenerate-prompt')
const checkHermesWriting = process.argv.includes('--hermes-writing')
const checkSceneAnchor = process.argv.includes('--video-scene-anchor')
const offlineVideo = checkVideoCardSwitch || checkSceneAnchor
const originalZip = unzipSync(readFileSync(path.join(root, 'resources/drama-master-table/drama-master-table.zip')))
const readExample = extension => Buffer.from(originalZip['drama-master-table/assets/example/末班车.' + extension])
const exampleJson = path.join(temp, '末班车.json')
const receipts = path.join(temp, 'skill-receipts.jsonl')
const writingDirectory = path.join(temp, '写词 Skill 目录')
const directorSkill = rule => Buffer.from('---\nname: cinematic-director\ndescription: 桌面写词验收\n---\n' + rule)
const directorPackage = rule => zipSync({ 'director/SKILL.md': directorSkill(rule) })
mkdirSync(path.join(writingDirectory, 'cinematic-director'), { recursive: true })
writeFileSync(path.join(writingDirectory, 'cinematic-director', 'SKILL.md'), directorSkill('按文件夹规则写词'))
writeFileSync(path.join(writingDirectory, '预设.zip'), directorPackage('按 ZIP 规则写词'))
const liveSkill = path.join(writingDirectory, '分镜.skill')
writeFileSync(liveSkill, directorPackage('按旧版分镜规则写词'))
const writingSkillName = 'production-stills'
const writingSkill = path.join(temp, writingSkillName)
const entryRule = '人物定妆采用单幅环境半身照，写明镜头焦距。'
const nestedRule = '道具提示词以材质和磨损程度开头。'
mkdirSync(path.join(writingSkill, 'references'), { recursive: true })
writeFileSync(path.join(writingSkill, 'SKILL.md'), [
  '---', 'name: ' + writingSkillName, 'description: 为剧照编写提示词', '---', entryRule,
  '成品示例见 [验收样例](references/成品.json)。道具参考 [材质](references/道具.md) 和 [色卡](references/色卡.png)。',
].join('\n'))
writeFileSync(path.join(writingSkill, 'references', '成品.json'), JSON.stringify({
  '缺角红车票': '红色票纸，缺角有细小绒边。',
  '周叔（站务制服）': '50mm 平视半身照。周叔身穿藏蓝站务制服站在月台边，身后是候车室的暖光。',
}))
writeFileSync(path.join(writingSkill, 'references', '备用场景.md'), 'UNRELATED-ARCHIVE-FIXTURE')
writeFileSync(path.join(writingSkill, 'references', '道具.md'), nestedRule)
const writingReference = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAD0lEQVR4nGNgOHEWhCAUACkmBlXbtu6WAAAAAElFTkSuQmCC', 'base64',
)
writeFileSync(path.join(writingSkill, 'references', '色卡.png'), writingReference)
const withRelationship = JSON.parse(readExample('json').toString('utf8'))
withRelationship.meta.character_relations = [{ from: 'ZHOU', to: 'LIN', label: '交票', sceneId: '01',
  quote: '平静地把一张缺角的红车票递给她' }]
writeFileSync(exampleJson, JSON.stringify(withRelationship))
// Runs only inside the isolated Electron test main. Each native request receives its original fixture scene.
async function fixtureNativeDraft(request, samplePath, logPath, rules) {
  if (request.message.includes('任务为单场资产补漏')) {
    if (request.scope !== 'drama' || !request.execution || request.projectId !== 'drama-ui-test') throw Error('Unexpected review scope')
    const selected = JSON.parse(request.message.trim().split('\n').at(-1))
    globalThis.sceneReviewCalls = [...(globalThis.sceneReviewCalls || []), selected]
    return { text: JSON.stringify({ candidates: [
      { category: 'prop', name: '秒针', quote: '秒针仍在走。', reason: '供钟表特效独立动画使用' }, { category: 'prop', name: '钟面', quote: '墙上的圆钟指向十点', reason: '供特写合成使用的可读底版' },
      { category: 'prop', name: '无依据的物件', quote: '这不是原文。' },
    ] }) }
  }
  if (request.projectId !== 'drama-original-test' || !request.threadId.startsWith('drama-draft-')) throw new Error('Unexpected native model request')
  const fs = require('node:fs')
  if (!request.execution || request.scope !== 'drama') throw Error('Breakdown lost its read-only execution scope')
  const raw = JSON.parse(fs.readFileSync(samplePath, 'utf8'))
  const sc = request.message.match(/本段原文（仅此段补入现有工作稿）：\s*SC(\d+)/u)?.[1]
  if (!raw.source_check[sc]) throw new Error('Unexpected source scene in model fixture')
  const response = scenePayload(raw, sc)
  const previous = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : []
  const attempt = previous.filter(call => call.sc === sc).length + 1
  const interrupt = ['01', '02'].includes(sc) && attempt === 1
  const profile = JSON.parse(request.message.match(/^本次写词来源：([^\r\n]+)/mu)?.[1] || 'null')
  const selected = request.skills.find(item => item.id.startsWith('writing-bound:'))
  if (!selected) throw new Error('Missing bound Skill for breakdown')
  const read = async relative => {
    const result = await request.execution.mcpClient.callTool('oxlyc_read_draft_skill', { path: relative, skillId: selected.id })
    return JSON.parse(result.content[0].text).content
  }
  const entry = await read('SKILL.md')
  const relative = entry.match(/\[材质\]\(([^)]+)\)/u)?.[1]
  if (!relative || !entry.includes(rules[0]) || !(await read(relative)).includes(rules[1])) throw Error('Cannot open selected Skill references')
  const colorCard = entry.match(/\[色卡\]\(([^)]+)\)/u)?.[1]
  const colorImage = await request.execution.mcpClient.callTool('oxlyc_read_draft_skill', { path: colorCard, skillId: selected.id })
  if (!colorImage.content.some(item => item.type === 'image' && item.data)) throw Error('Expected an image from the referenced color card')
  fs.appendFileSync(logPath, JSON.stringify({ sc, projectId: request.projectId, canvasId: request.canvasId, threadId: request.threadId,
    agent: request.agent, model: request.model, skillIds: request.skillIds, profile,
    pasted: rules.some(rule => request.message.includes(rule)) || request.message.includes('UNRELATED-ARCHIVE-FIXTURE'),
    attachments: request.attachments || [], relative }) + '\n')
  if (interrupt) throw Error('模拟连接中断')
  if (sc === '01' && attempt === 2) response.source_check[sc][0].quote = '测试待核对引文'
  const result = { text: JSON.stringify(response) }
  if ((sc === '02' && attempt === 2) || sc === '03') {
    request.onEvent({ type: 'runtime-status', label: '模拟助手正在思考 · SC' + sc })
    return new Promise((resolve, reject) => {
      const remove = () => globalThis.heldDramaReplies.delete(request.requestId)
      request.signal.addEventListener('abort', () => { remove(); reject(Error('已停止')) }, { once: true })
      globalThis.heldDramaReplies.set(request.requestId, { sc, deliver: () => { remove(); resolve(result) } })
    })
  }
  return result
}
writeFileSync(
  entry,
  [
    "const {app,BrowserWindow,ipcMain,dialog,shell}=require('electron')",
    // A fresh Windows profile can lose its encryption key on forced exit. The mock local API only uses 'test-only'.
    checkAssetResume ? "require('electron').safeStorage.isAsyncEncryptionAvailable = async () => false" : '',
    process.argv.includes('--generation-close') ? '(' + installCloseFixture.toString() + ')(ipcMain)' : '',
    process.argv.includes('--generation-resume') ? '(' + installResumeFixture.toString() + ')(ipcMain)' : '',
    checkRegeneration ? '(' + installRegenerationFixture.toString() + ')(ipcMain)' : '',
    checkCanvasAutoCards ? '(' + installCanvasCardFixture.toString() + ')(' + JSON.stringify(root) + ')' : '',
    "shell.openPath=async location=>{globalThis.dramaOpenedDirectory=location;return ''}",
    "shell.showItemInFolder=location=>{globalThis.dramaRevealedImage=location}",
    checkCategorySource ? 'globalThis.testTrash = []; shell.trashItem = async file => {const fs=require("fs"), p=require("path"), root=' + JSON.stringify(temp)
      + '; if(!fs.realpathSync(file).startsWith(fs.realpathSync(root)+p.sep)) throw Error("Outside test directory"); fs.renameSync(file,p.join(root,"trash-"+globalThis.testTrash.length));globalThis.testTrash.push(file)}' : '',
    'app.setAppPath(' + JSON.stringify(root) + ')',
    checkHermesWriting ? '(' + installHermesWritingFixture.toString() + ')(ipcMain, require, ' + JSON.stringify(path.join(root, 'dist-electron')) + ')' : '',
    "app.on('browser-window-created',(_e,w)=>w.setOpacity(0))",
    'dialog.showSaveDialog=async()=>({canceled:false,filePath:globalThis.dramaBackupFixture || ' + JSON.stringify(path.join(temp, 'report.html')) + '})',
    'dialog.showOpenDialog=async(...args)=>{if(!args.at(-1).properties.includes("openDirectory")) {if(globalThis.dramaBackupFixture)return {canceled:false,filePaths:[globalThis.dramaBackupFixture]};throw Error("Unexpected file dialog")}return {canceled:false,filePaths:[globalThis.dramaFixtureDirectory || ' + JSON.stringify(writingSkill) + ']}}',
    "const h=ipcMain.handle.bind(ipcMain);ipcMain.handle=(c,f)=>h(c,async(...a)=>{if(c==='oxlyc:dreamina:status'||c==='oxlyc:libtv:status')return{installed:false,loggedIn:false};if(c==='oxlyc:bots:desktop'&&a[1]?.kind!=='work-state'){const q=a[1];if(q.kind==='prepare')return{profile:'oxlyc',storage:{'group-chats':{}}};if(q.method==='profiles.list')return{profiles:[],bot_mode_protocol:true};if(q.method==='profiles.sessions'||q.method==='session.list')return{sessions:[]};return{}}return f(...a)})",
    `const scenePayload = ${scenePayload.toString()}`,
    `const nativeFixture = ${fixtureNativeDraft.toString()}`,
    `const writingPreviewFixture = ${fixtureWritingPreview.toString()}`,
    process.argv.includes('--minimax-writing-live') ? '' : `require(${JSON.stringify(path.join(root, 'tests/ux/drama-writing-codex.cjs'))}).installWritingCodexFixture(${JSON.stringify(root)}, input =>
       nativeFixture(input, ${JSON.stringify(exampleJson)}, ${JSON.stringify(receipts)}, ${JSON.stringify([entryRule,nestedRule])}))`,
    `globalThis.seedProjectDramaTask = (id, args) => require(${JSON.stringify(path.join(root, 'dist-electron/dramaAssets/projectAnalysis.js'))}).runProjectDramaAnalysis(
        require(${JSON.stringify(path.join(root, 'dist-electron/projects/repository.js'))}).projectDirById(id), id, args)`,
    `globalThis.rewriteExistingAssets = (id, args) => require(${JSON.stringify(path.join(root, 'dist-electron/dramaAssets/assetPromptRewrite.js'))}).runAssetPromptRewrite(
        require(${JSON.stringify(path.join(root, 'dist-electron/projects/repository.js'))}).projectDirById(id), id, args)`,
    'globalThis.heldDramaReplies=new Map()',
    'globalThis.dramaCanvasUsage=[];globalThis.dramaApiCalls=[]',
    `const handle = ipcMain.handle.bind(ipcMain)
     ipcMain.handle = (channel, handler) => {
       if (${checkLookDraft || checkPortraitStudio} && ['oxlyc:native-canvas:start', 'oxlyc:agents:chatV2:start', 'oxlyc:tasks:run', 'oxlyc:tasks:grant-spend',
         'oxlyc:drama-assets:write-with-api', 'oxlyc:drama-assets:run-api'].includes(channel)) {
         return handle(channel, (event, request) => {
           if (${checkPortraitStudio && process.argv.includes('--wardrobe-context') && !process.argv.includes('--minimax-writing-live')} &&
             channel === 'oxlyc:native-canvas:start' && request.agent === 'codex' && globalThis.wardrobeAdvice?.armed &&
             request.message.startsWith('为角色提供 3 套穿搭建议。')) {
             globalThis.wardrobeAdvice.armed = false
             return handler(event, request)
           }
           ;(globalThis.lookDraftCalls ??= []).push(channel)
           throw Error('The look draft must stay offline')
         })
       }
       if (${checkManualAsset || checkCanvasAutoCards} && ['oxlyc:native-canvas:start', 'oxlyc:tasks:run', 'oxlyc:tasks:grant-spend'].includes(channel)) {
         return handle(channel, () => { (globalThis.manualAssetCalls ??= []).push(channel); throw Error('Manual asset entry must work offline') })
       }
       if (${offlineVideo} && channel === 'oxlyc:tasks:run') return handle(channel, (_event, payload) => {
         (globalThis.videoCardRuns ??= []).push(payload)
         return { id:'video-card-input-audit', status:'failed', assets:[], error:'Offline fixture captured the video input' }
       })
       if (${process.argv.includes('--analysis-resume')} && ['oxlyc:native-canvas:start', 'oxlyc:tasks:run', 'oxlyc:tasks:grant-spend'].includes(channel)) {
         return handle(channel, () => { (globalThis.unexpectedResumeCalls ??= []).push(channel); throw Error('Resuming should open an unsent draft') })
       }
       if (${process.argv.includes('--saved-card-prompts')} && channel === 'oxlyc:native-canvas:start') {
         return handle(channel, () => { globalThis.dramaPromptFixture.writes.push(channel); throw Error('Unexpected writing turn for an edited saved prompt') })
       }
       if (${process.argv.includes('--scene-generation-entry')} && channel === 'oxlyc:tasks:run') {
         return handle(channel, () => { globalThis.rejectedSceneGenerationCalls = (globalThis.rejectedSceneGenerationCalls || 0) + 1; throw Error('Unexpected model submission from generation entry test') })
       }
       if (${process.argv.includes('--prompt-reference-previews')} && ['oxlyc:preview:lookup', 'oxlyc:preview:generate'].includes(channel)) {
         return handle(channel, (event, payload) => {
           (globalThis.dramaPreviewRequests ??= []).push(...[payload].flat())
           return handler(event, payload)
         })
       }
       if (${process.argv.includes('--minimax-writing-live')} && (channel === 'oxlyc:native-canvas:models' || channel === 'oxlyc:native-canvas:connection-status')) {
         return handle(channel, (event, agent, ...rest) => agent === 'minimax' ? handler(event, agent, ...rest)
           : {installed:false,loggedIn:false,models:[],authState:'unknown',message:''})
       }
       if (channel === 'oxlyc:drama-assets:image') return handle(channel, (...args) => {
         if (globalThis.dramaPromptFixture?.saveTimeout) throw Error('Fetch timed out after 60000ms')
         return handler(...args)
       })
       if (channel === 'oxlyc:native-canvas:usage') return handle(channel, () => globalThis.dramaCanvasUsage)
       if (channel === 'oxlyc:native-canvas:models') return handle(channel, (_event, agent) => ({
         installed:true, loggedIn:true, message:'', models:[{id:agent+'-fixture',name:agent+' fixture',isDefault:true}]
       }))
       if (channel === 'oxlyc:native-canvas:connection-status') return handle(channel, () => ({
         installed:true,authState:'verified',message:''
       }))
       if (channel === 'oxlyc:tasks:run') return handle(channel, (event, payload, progressId) => {
         if (${process.argv.includes('--saved-card-prompts')} && payload.request.kind === 'chat') {
           globalThis.dramaPromptFixture.writes.push('chat'); throw Error('Unexpected writing request for an edited saved prompt')
         }
         if (!payload.vendor.startsWith('drama-fixture-') || process.env.OXLYC_E2E_BREAKDOWN_STREAM === '1') return handler(event, payload, progressId)
         globalThis.dramaTurnaroundFixture?.requestKinds?.push(payload.request.kind)
         const previewResponse = writingPreviewFixture(payload)
         if (previewResponse) return previewResponse
         if (payload.request.kind === 'image_edit' && globalThis.dramaTurnaroundFixture) {
           const fixture = globalThis.dramaTurnaroundFixture
           fixture.requests.push(payload.request)
           const result = { id:'fixture-turnaround', kind:'image_edit', status:'succeeded', assets:fixture.urls.map(url => ({type:'image',url})), raw:{} }
           return fixture.pending ? fixture.pending.then(() => result) : result
         }
         const sc = payload.request.prompt.match(/本段原文（仅此段补入现有工作稿）：\\s*SC(\\d+)/u)?.[1]
         const raw = JSON.parse(require('node:fs').readFileSync(${JSON.stringify(exampleJson)}, 'utf8'))
         if (!sc || !raw.source_check[sc]) throw Error('Expected one source scene per fixture API call')
         globalThis.dramaApiCalls.push({ vendor:payload.vendor, sc })
         return { id:'draft-'+sc, kind:'chat', status:'succeeded', assets:[],
           raw:{ choices:[{message:{content:JSON.stringify(scenePayload(raw, sc))}}] } }
       })
       if (channel === 'oxlyc:native-canvas:start') return handle(channel, (event, request) => {
         globalThis.dramaTurnaroundFixture?.requestKinds?.push('native-draft')
         if (!globalThis.dramaWritingError) return handler(event, request)
         event.sender.send('oxlyc:native-canvas:event', { sessionId: request.requestId, event: { type: 'error', message: globalThis.dramaWritingError } })
         return { ok: true }
       })
       return handle(channel, handler)
     }`,
    'require(' + JSON.stringify(path.join(root, 'dist-electron/main.js')) + ')',
  ].join(';\n'),
)
const progressProvider = checkAssetResume || process.argv.includes('--breakdown-progress') ? await localBreakdownStream() : null
const env = {
  ...process.env,
  OXLYC_E2E: '1',
  OXLYC_E2E_BREAKDOWN_STREAM: progressProvider ? '1' : '0',
  OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1',
  OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_PROJECTS_DIR: path.join(temp, 'projects'),
  OXLYC_ELECTRON_USER_DATA_DIR: userData,
  OXLYC_SETTINGS_DIR: userData,
  HERMES_HOME: path.join(temp, 'hermes'),
  OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0',
}
delete env.ELECTRON_RUN_AS_NODE
delete env.VITE_DEV_SERVER_URL
delete env.OXLYC_DESKTOP_DEV
const require = createRequire(import.meta.url)
const { CURRENT_CATALOG_VERSION } = require(path.join(root,'dist-electron/catalog/types.js'))
const stamp = new Date().toISOString()
const testVendors = ['A','B'].map(letter => ({
  key:'drama-fixture-'+letter.toLowerCase(), name:'验收连接 '+letter, enabled:true, authType:'bearer',
  baseUrlHint:progressProvider?.baseUrl || 'http://127.0.0.1:9/v1', createdAt:stamp, updatedAt:stamp,
}))
mkdirSync(userData, {recursive:true})
if (offlineVideo) testVendors.push({ ...testVendors[0], key:'sixhome', name:'6home' })
writeFileSync(path.join(userData,'model-catalog.json'), JSON.stringify({ version:CURRENT_CATALOG_VERSION,
  vendors:testVendors, models:[...testVendors.map(v=>({vendorKey:v.key,modelKey:'shared-test-model',labelZh:'双来源模型',
    kind:'text',enabled:true,createdAt:stamp,updatedAt:stamp})), ...imageParameterModels(testVendors[0].key, stamp),
    ...(checkHermesWriting ? [{ vendorKey: testVendors[0].key, modelKey: 'deepseek-flash', labelZh: 'DeepSeek 离线验收',
      kind: 'text', enabled: true, createdAt: stamp, updatedAt: stamp }] : []),
    ...(offlineVideo ? [{vendorKey:'sixhome',modelKey:'seedance-2.5',kind:'video',labelZh:'Seedance 2.5',enabled:true,
      meta:{archetypeId:'sixhome-video'},createdAt:stamp,updatedAt:stamp}] : [])], mappings:[],
  apiKeysByVendor:Object.fromEntries(testVendors.map(v=>[v.key,{vendorKey:v.key,apiKey:'test-only',enc:'plain',enabled:true,createdAt:stamp,updatedAt:stamp}])),
}))
const launchApp = () => electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env })
let app = await launchApp()
const sample = {
  meta: { title: '候车室验收' },
  roles: [{ key: 'lin', name: '林岚', type: '主角' }],
  assets: {
    人物资产: [['林岚（雨衣）', '1-1', '灰色雨衣定妆照']],
    场景资产: [['候车室', '1-1、1-2', '夜间的候车室']],
    道具资产: [['车票', '1-1', '缺角车票']],
  },
  scene_index: [
    { sc: '1-1', scname: '交票' },
    { sc: '1-2', scname: '空镜', scenes: ['候车室'] },
  ],
  rows: [
    {
      role_key: 'lin',
      sc: '1-1',
      scname: '交票',
      fit: '雨衣',
      state: '无',
      asset: '林岚（雨衣）',
      scenes: ['候车室'],
      props: ['车票'],
    },
  ],
}
const overview = lib => lib.getByRole('region', { name: '资产总览', exact: true })
const overviewCard = (lib, name) => overview(lib).getByRole('article', { name, exact: true })
const batchActions = lib => lib.getByRole('region', { name: '批量制作', exact: true })

async function openOverview(lib) {
  const home = lib.getByRole('navigation', { name: '资产库视图' }).getByRole('button', { name: '资产档案', exact: true })
  await home.waitFor()
  if (await home.getAttribute('aria-pressed') !== 'true') await home.click()
  await lib.getByRole('group', { name: '资产视图' }).getByRole('button', { name: '总览', exact: true }).click()
  await lib.getByRole('group', { name: '资产分类' }).waitFor()
}

async function generateMissingForProject(lib, count) {
  await lib.getByRole('button', { name: '批量制作', exact: true }).click()
  const actions = batchActions(lib)
  await actions.getByRole('button', { name: '全选筛选结果', exact: true }).click()
  assert.equal(await overview(lib).getByRole('checkbox', { checked: true }).count(), count)
  await actions.getByRole('button', { name: /^生成全剧缺失素材/ }).click()
}

// The full per-scene editor still exposes prompt editing and candidate management together.
async function openSceneEditor(lib, sceneId, name) {
  await lib.locator('details.drama-management > summary').waitFor()
  await lib.getByRole('button', { name: '按场制作', exact: true }).click()
  await lib.getByRole('combobox', { name: '制作场次', exact: true }).selectOption(sceneId)
  const mode = lib.getByRole('group', { name: '本场工作区' }).getByRole('button', { name: /^本场素材/ })
  if (await mode.isVisible()) await mode.click()
  await lib.getByRole('region', { name: '本场素材', exact: true }).getByRole('button', { name: '查看 ' + name, exact: true }).click()
  const details = lib.locator('.drama-inspector')
  assert.equal(await details.getByLabel('资产名称', { exact: true }).inputValue(), name)
  return details
}

let page
async function runChecks() {
  page = await app.firstWindow()
  page.setDefaultTimeout(25000)
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(e.message))
  // On a fresh profile the first BrowserWindow may still be showing about:blank.
  await page.waitForURL(url => url.pathname.endsWith('/index.html'), { waitUntil: 'domcontentloaded' })
  const defaultDirectory = path.join(userData, 'writing-skills')
  // Fresh installations seed writing skills after the first paint, later on low-memory devices.
  const defaultSkill = path.join(defaultDirectory, 'cinematic-director', 'SKILL.md')
  const deadline = Date.now() + 25000
  while (!existsSync(defaultSkill) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 100))
  assert.match(readFileSync(defaultSkill, 'utf8'), /name: cinematic-director/)
  await page.evaluate(async () => {
    await window.oxlycDesktop.projects.create({
      id: 'drama-ui-test',
      name: '资产库验收',
      payload: {
        generationCanvas: { nodes: [], edges: [], groups: [], selectedNodeIds: [] },
        workbenchDocument: {
          version: 1,
          title: '验收',
          contentJson: { type: 'doc', content: [{ type: 'paragraph' }] },
          updatedAt: Date.now(),
        },
      },
    })
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1']) localStorage.setItem(key, 'seen')
    location.hash = '/studio'
  })
  if (process.argv.includes('--outfit-references')) await seedOutfitCanvas(page)
  const canvasImage = process.argv.includes('--place-candidate') &&
    await (await import('./drama-place-candidate.mjs')).seedCanvasImage(page)
  const videoCard = checkVideoCardSwitch && await (await import('./drama-video-card-switch.mjs')).seedVideoCardSwitch(page, checkCategorySource)
  const sceneAnchor = checkSceneAnchor && await (await import('./drama-video-scene-anchor.mjs')).seedSceneAnchor(page)
  const promptReferences = process.argv.includes('--prompt-reference-previews') && await seedPromptReferences(page)
  if (process.argv.includes('--scene-production')) {
    const { seedSceneVideo } = await import('./drama-scene-production.mjs')
    await seedSceneVideo(page, temp)
  }
  if (process.argv.includes('--scene-shot-references')) {
    const { seedShotReferences } = await import('./drama-scene-production.mjs')
    await seedShotReferences(page, sample)
  }
  await page.reload()
  await page.locator('[data-project-card] .library-project-cover').first().click()
  await page.locator('.workbench-shell__body[aria-busy="false"]').waitFor()
  await page.getByRole('button', { name: '画布', exact: true }).click()
  await page.locator('.generation-canvas-v2__stage').hover()
  const lib = page.locator('dialog.drama-workspace')
  if (checkHermesWriting) {
    await verifyHermesWriting({ app, page, pageErrors, defaultDirectory, temp, sample })
    assert.deepEqual(pageErrors, [])
    return
  }
  if (checkRegeneration) {
    await verifyRegeneration({ app, page, temp, pageErrors })
    assert.deepEqual(pageErrors, [])
    return
  }
  if (checkPortraitStudio) {
    const { verifyPortraitStudio } = await import('./drama-portrait-studio.mjs')
    await verifyPortraitStudio({ app, page, root, temp, pageErrors })
    assert.deepEqual(pageErrors, [])
    return
  }
  if (checkLookDraft) {
    const { verifyLookDraft } = await import('./drama-look-draft.mjs')
    await verifyLookDraft(app, page, pageErrors)
    assert.deepEqual(pageErrors, [])
    return
  }
  if (checkCanvasAutoCards) {
    await verifyCanvasAutoCards(app, page, pageErrors)
    assert.deepEqual(pageErrors, [])
    return
  }
  if (process.argv.includes('--scene-shot-references')) {
    const { verifyShotReferences } = await import('./drama-scene-production.mjs')
    await verifyShotReferences(app, page, temp)
    assert.deepEqual(pageErrors, [])
    return
  }
  if (sceneAnchor) {
    await (await import('./drama-video-scene-anchor.mjs')).verifySceneAnchor(app, page, sceneAnchor, pageErrors)
    assert.deepEqual(pageErrors, [])
    return
  }
  if (videoCard) {
    const checks = await import('./drama-video-card-switch.mjs')
    if (checkCategorySource) await checks.verifyCategorySource(app, page, videoCard, pageErrors)
    else await checks.verifyVideoCardSwitch(app, page, videoCard, pageErrors)
    assert.deepEqual(pageErrors, [])
    return
  }
  if (process.argv.includes('--library-sections-layout')) {
    const { verifyLibrarySectionsLayout } = await import('./drama-library-sections-layout.mjs')
    await verifyLibrarySectionsLayout(app, page, exampleJson, pageErrors)
    assert.deepEqual(pageErrors, [])
    return
  }
  if (process.argv.includes('--analysis-resume')) {
    await verifyAnalysisResume(app, page, pageErrors)
    assert.deepEqual(pageErrors, [])
    return
  }
  if (['--analysis-escape', '--empty-library-home', '--analysis-preview-layout'].some(flag => process.argv.includes(flag))) {
    await verifyConversationHandoff(app, page, withRelationship, readExample('txt').toString('utf8'),
      { nativeEscape: process.argv.includes('--analysis-escape'), unpublishedHome: process.argv.includes('--empty-library-home'),
        previewLayout: process.argv.includes('--analysis-preview-layout') })
    assert.deepEqual(pageErrors, [])
    return
  }
  if (process.argv.includes('--scene-generation-entry')) {
    const { verifySceneGenerationEntry } = await import('./drama-scene-generation-entry.mjs')
    await verifySceneGenerationEntry({ app, page, pageErrors, temp })
    return
  }
  if (process.argv.includes('--project-generation-entry')) {
    const { verifyProjectGenerationEntry } = await import('./drama-project-generation-entry.mjs')
    const { importDramaMasterTable } = require(path.join(root, 'dist-electron/shared/drama/model.js'))
    await verifyProjectGenerationEntry(app, page, importDramaMasterTable(sample), sample, pageErrors)
    return
  }
  if (canvasImage) {
    const { verifyCanvasImagePlacement } = await import('./drama-place-candidate.mjs')
    await verifyCanvasImagePlacement({ app, page, fixture: canvasImage, native: process.argv.includes('--native-window'), pageErrors })
    assert.deepEqual(pageErrors, [])
    return
  }
  if (promptReferences) {
    await verifyPromptReferences({ app, page, temp, ...promptReferences })
    assert.deepEqual(pageErrors, [])
    return
  }
  if (process.argv.includes('--scene-variants')) {
    const { verifySceneVariants } = await import('./drama-scene-variants.mjs')
    await verifySceneVariants({ app, page, temp, pageErrors })
    assert.deepEqual(pageErrors, [])
    return
  }
  if (process.argv.includes('--minimax-writing-live')) {
    const opened = app.waitForEvent('window')
    await page.getByRole('button', { name: '全剧资产库', exact: true }).click()
    const child = await opened
    child.on('pageerror', e => pageErrors.push(e.message))
    const lib = child.locator('dialog.drama-workspace')
    await lib.getByRole('button', { name: '导入已有工作稿', exact: true }).click()
    await lib.locator('.drama-file input').setInputFiles({ name: 'sample.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(sample)) })
    await lib.getByRole('button', { name: '铺入资产库', exact: true }).click()
    await openOverview(lib)
    await overviewCard(lib, '车票').locator('.drama-name').click()
    await lib.getByRole('button', { name: '高级生成', exact: true }).click()
    const plan = lib.getByRole('region', { name: '批量出图计划' })
    const { studioControls } = await import('./drama-portrait-studio.mjs')
    const studio = studioControls(plan)
    await studio.choose('cinematic-director')
    const writer = await studio.openWriter()
    await writer.getByRole('button', { name: /MiniMax Code/ }).click()
    await studio.closePicker()
    await plan.locator('.node-inline-composer__model').click()
    await lib.locator('.drama-parameter-popovers').getByRole('option', { name: /参数验收单图/ }).click()
    await plan.getByRole('button', { name: '写词并预览 · 1 项', exact: true }).click({ timeout: 90_000 })
    const output = lib.getByRole('textbox', { name: '成品提示词' })
    await output.or(plan.getByRole('alert')).first().waitFor({ timeout: 180_000 })
    if (!await output.isVisible()) throw Error(await plan.getByRole('alert').innerText())
    const prompt = await output.inputValue()
    assert.ok(prompt.trim().length > 10)
    assert.ok(await lib.getByRole('button', { name: '确认生成 1 项', exact: true }).isVisible())
    assert.deepEqual(pageErrors, [])
    console.log('Real MiniMax Code → bound Skill → asset preview:', prompt.length, 'characters, image awaiting confirmation.')
    return
  }
  if (progressProvider) {
    if (checkAssetResume) {
      await verifyBreakdownAssetResume({ app, page, provider: progressProvider, inventory: scenePayload(withRelationship, '01'),
        script: readExample('txt').toString('utf8').split(/^SC02/m)[0].trim(), restart: async () => {
          const pid = await app.evaluate(() => process.pid)
          const exited = app.waitForEvent('close')
          assert.ok(process.kill(pid, 'SIGKILL'), 'Terminate only the isolated Electron main while its third stream is open')
          await exited
          app = await launchApp()
          page = await app.firstWindow()
          page.setDefaultTimeout(25000)
          page.on('pageerror', e => pageErrors.push(e.message))
          await page.waitForURL(url => url.pathname.endsWith('/index.html'), { waitUntil: 'domcontentloaded' })
          await page.evaluate(() => { location.hash = '/studio?projectId=drama-ui-test' })
          return { app, page }
        } })
    } else await verifyBreakdownProgress({ app, page, temp, defaultDirectory, provider: progressProvider, sample: withRelationship })
    assert.deepEqual(pageErrors, [])
    return
  }
  if (process.argv.includes('--library-load-error')) {
    await app.evaluate(({session}) => {
      session.defaultSession.webRequest.onBeforeRequest({urls:['file://*/*']}, (request, callback) =>
        callback({cancel:/\/DramaWorkspace-[^/]+\.js$/u.test(request.url)}))
    })
    const opened = app.waitForEvent('window')
    const entry = page.getByRole('button', {name:'全剧资产库', exact:true})
    await entry.click()
    const child = await opened
    const recovery = child.getByRole('alert')
    await recovery.getByText('全剧资产库未能打开').waitFor()
    const recoveryLayout = await recovery.evaluate(element => {
      for (const link of document.querySelectorAll('link[rel="stylesheet"]')) link.disabled = true
      return getComputedStyle(element).display
    })
    assert.equal(recoveryLayout, 'grid', 'Recovery must be styled when the copied stylesheets are unavailable')
    assert.ok(await recovery.getByRole('button', {name:'重新加载工作台'}).isVisible())
    await Promise.all([child.waitForEvent('close'), recovery.getByRole('button', {name:'关闭', exact:true}).click()])
    await entry.waitFor()
    console.log('Verified a missing library module shows recovery in the child and the canvas stays usable.')
    return
  }
  if (process.argv.includes('--native-library')) {
    const entryButton = page.getByRole('button', { name: '全剧资产库', exact: true })
    const open = async () => {
      const created = app.waitForEvent('window')
      await entryButton.click()
      const child = await created
      child.on('pageerror', error => pageErrors.push(error.message))
      return child
    }
    const hostWindow = await app.browserWindow(page)
    const child = await open()
    const native = child.locator('dialog.drama-workspace')
    await native.waitFor()
    await child.reload()
    await native.getByRole('heading', {name:'全剧资产库', exact:true}).waitFor()
    await entryButton.click()
    assert.equal(await native.count(), 1)
    assert.equal(await lib.count(), 0)
    assert.equal(await child.title(), '全剧资产库')
    await native.getByRole('button', { name: '分析剧本', exact: true }).click()
    const script = native.getByRole('textbox', { name: '剧本原文' })
    await script.fill('场一 车站，夜。')
    const analysisSettings = native.getByText('分析设置', {exact:true})
    await analysisSettings.click()
    const skillList = native.getByRole('radiogroup', {name:'提示词 Skill', exact:true})
    const followsProject = skillList.getByRole('radio', {name:/跟随项目.*总表规则/})
    await followsProject.waitFor()
    await followsProject.focus()
    await child.keyboard.press('ArrowDown')
    assert.ok(await skillList.getByRole('radio', {name:'总表默认规则'}).isChecked())
    await native.getByRole('button', {name:'导入文件夹', exact:true}).click()
    await skillList.getByRole('radio', {name:writingSkillName, checked:true}).waitFor()
    await followsProject.check()
    await native.locator('.drama-skill-list').screenshot({path:path.join(temp, 'native-writing-skills.png')})
    console.log('Verified native writing skill choices, arrow keys and folder import. Screenshot:', path.join(temp, 'native-writing-skills.png'))
    await analysisSettings.click()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => win.getTitle() === '全剧资产库').minimize())
    await entryButton.click()
    await child.waitForFunction(() => !document.hidden)
    assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => win.getTitle() === '全剧资产库').isMinimized()), false)
    assert.equal(await script.inputValue(), '场一 车站，夜。')
    assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter(w => w.getTitle() === '全剧资产库').length), 1)
    await hostWindow.evaluate(win => win.minimize())
    await native.getByRole('button', { name: '已有工作稿', exact: true }).click()
    await native.getByLabel('原版工作稿 JSON', { exact: true }).setInputFiles(exampleJson)
    await native.getByRole('button', { name: '校核并预览', exact: true }).click()
    await native.getByRole('button', { name: '铺入资产库', exact: true }).click()
    await verifyLibraryTopSelection(native)
    await native.locator('.drama-report-card strong').dblclick()
    const reader = child.frameLocator('iframe[title="原版全剧总表阅读器"]')
    await reader.locator('#directory .entry').first().waitFor()
    await reader.locator('button[data-view=scene]').click()
    await reader.locator('#directory .entry').filter({ hasText: '赶车' }).click()
    await reader.locator('article.record[data-scene="02"] [data-dopi-action=generate]').first().click()
    const scenePlan = native.getByRole('region', { name: '批量出图计划' })
    await scenePlan.getByRole('button', { name: '关闭', exact: true }).focus()
    await child.keyboard.press('Escape')
    await scenePlan.waitFor({ state: 'detached' })
    assert.match(await reader.locator('#selected-title').innerText(), /赶车/)
    await reader.locator('article.record[data-scene="02"] [data-dopi-action=filter]').first().click()
    await native.getByRole('combobox', { name: '筛选场次' }).waitFor()
    assert.equal(await native.getByRole('combobox', { name: '筛选场次' }).inputValue(), '02')
    const canvases = native.getByRole('combobox', { name: '关联场次子项目' })
    const canvasId = await canvases.locator('option:not([disabled])').evaluateAll(items => items.find(item => item.value)?.value)
    assert.ok(canvasId)
    await canvases.selectOption(canvasId)
    await hostWindow.evaluate(win => win.restore())
    await page.getByRole('button', { name: '创作', exact: true }).click()
    await page.locator('.workbench-shell[data-workspace-mode=creation]').waitFor()
    await native.getByRole('button', { name: '进入场次画布' }).click()
    await page.locator('.workbench-shell[data-workspace-mode=generation]').waitFor()
    assert.ok(!child.isClosed() && !page.isClosed())
    await page.locator('.generation-canvas-v2__stage').hover()
    await entryButton.click()
    assert.equal(await native.getByRole('button', { name: '关闭全剧资产库' }).count(), 0)
    const libraryWindow = await app.browserWindow(child)
    await Promise.all([child.waitForEvent('close'), libraryWindow.evaluate(win => win.close())])
    const projectRoot = await page.evaluate(async () => (await window.oxlycDesktop.projects.read('drama-ui-test')).lastKnownRootPath)
    const legacy = seedLegacyDramaOriginals(projectRoot, readFileSync(path.join(root, 'resources/window-icons/cthink.png')))
    const reopened = await open()
    const reopenedLibrary = reopened.locator('dialog.drama-workspace')
    const details = await openSceneEditor(reopenedLibrary, '01', '林岚01')
    await details.getByRole('button', { name: '添加候选图', exact: true }).click()
    const imageFile = path.join(root, 'resources/window-icons/drama-library.png')
    await details.getByLabel('上传本地文件', { exact: true }).setInputFiles(imageFile)
    const picture = details.locator('.drama-preview-picture').first()
    await details.getByRole('button', { name: '添加候选图', exact: true }).focus()
    await picture.hover()
    assert.equal(await picture.evaluate(element => element.contains(element.ownerDocument.activeElement)), false)
    const viewer = reopened.locator('.image-preview-dialog[open]')
    assert.equal(await viewer.count(), 0)
    await reopened.keyboard.press('Space')
    await viewer.waitFor()
    await viewer.locator('img').evaluate(image => image.decode())
    assert.equal(await page.locator('.image-preview-dialog').count(), 0)
    await reopened.keyboard.press('Space')
    await viewer.waitFor({ state: 'detached' })
    await verifyNamedDramaOriginals({ app, page, library: reopenedLibrary, details, picture, imageFile,
      alternate: path.join(root, 'resources/window-icons/comfyui.png'), backupFile: path.join(temp, '角色图片.dopi-assets.zip'), legacy })
    await Promise.all([reopened.waitForEvent('close'), page.reload()])
    assert.ok(!page.isClosed())
    console.log('Verified independent library window, taskbar restore, script editing, image preview and scene navigation.')
    assert.deepEqual(pageErrors, [])
    return
  }
  if (process.argv.includes('--character-graph')) {
    const { verifyCharacterGraph } = await import('./drama-character-graph.mjs')
    await verifyCharacterGraph(app, page, exampleJson, readExample('txt').toString('utf8'))
    assert.deepEqual(pageErrors, [])
    return
  }
  if (process.argv.includes('--asset-dialog-layout')) {
    const { verifyAssetDialogLayout } = await import('./drama-asset-dialog-layout.mjs')
    await verifyAssetDialogLayout(app, page, exampleJson)
    assert.deepEqual(pageErrors, [])
    return
  }
  if (process.argv.includes('--prompt-review')) {
    const { verifyPromptReview } = await import('./drama-prompt-review.mjs')
    await verifyPromptReview({ app, page, temp, sample })
    assert.deepEqual(pageErrors, [])
    return
  }
  if (process.argv.includes('--batch-references') && process.argv.includes('--native-window')) {
    const created = app.waitForEvent('window')
    await page.getByRole('button', { name: '全剧资产库', exact: true }).click()
    const child = await created
    child.on('pageerror', error => pageErrors.push(error.message))
    await verifyBatchReferences({ app, page: child, lib: child.locator('dialog.drama-workspace'), exampleJson, root, temp })
    assert.deepEqual(pageErrors, [])
    return
  }
  // Also run the existing in-canvas dialog cases when native popups are unavailable.
  const blockLibraryPopup = () => {
    const open = window.open.bind(window)
    window.open = (url, name, features) => name === 'oxlyc-drama-library' ? null : open(url, name, features)
  }
  if (process.argv.includes('--prompt-handoff')) {
    const { verifyPromptHandoff } = await import('./drama-prompt-handoff.mjs')
    const native = process.argv.includes('--native-window')
    if (!native) await page.evaluate(blockLibraryPopup)
    await verifyPromptHandoff({ app, page, native, sample, temp, pageErrors })
    assert.deepEqual(pageErrors, [])
    return
  }
  if (process.argv.includes('--prompt-copy')) {
    const { verifyPromptCopy } = await import('./drama-prompt-copy.mjs')
    const native = process.argv.includes('--native-window')
    if (!native) await page.evaluate(blockLibraryPopup)
    await verifyPromptCopy({ app, page, native, sample, pageErrors })
    assert.deepEqual(pageErrors, [])
    return
  }
  if (checkManualAsset) {
    const { verifyManualAsset } = process.argv.includes('--manage-states')
      ? await import('./drama-manage-states.mjs') : await import('./drama-manual-asset.mjs')
    const native = process.argv.includes('--native-window')
    if (!native) await page.evaluate(blockLibraryPopup)
    await verifyManualAsset({ app, page, native, pageErrors, root, temp, sample })
    assert.deepEqual(pageErrors, [])
    assert.deepEqual(await app.evaluate(() => globalThis.manualAssetCalls || []), [])
    return
  }
  if (process.argv.includes('--library-close-lifecycle')) {
    await verifyLibraryCloseLifecycle(app, page, blockLibraryPopup)
    assert.deepEqual(pageErrors, [])
    return
  }
  if (process.argv.includes('--return-to-canvas')) {
    await verifyLibraryReturn(app, page, blockLibraryPopup, pageErrors)
    assert.deepEqual(pageErrors, [])
    return
  }
  if (process.argv.includes('--scene-production')) {
    const native = process.argv.includes('--native-window')
    if (!native) { await page.addInitScript(blockLibraryPopup); await page.evaluate(blockLibraryPopup) }
    const { verifySceneProduction } = await import('./drama-scene-production.mjs')
    await verifySceneProduction({ app, page, native, sample, temp, pageErrors })
    assert.deepEqual(pageErrors, [])
    return
  }
  await page.addInitScript(blockLibraryPopup)
  await page.evaluate(blockLibraryPopup)
  if (process.argv.includes('--analysis-handoff')) {
    await verifyConversationHandoff(app, page, withRelationship, readExample('txt').toString('utf8'))
    assert.deepEqual(pageErrors, [])
    return
  }
  if (process.argv.includes('--generation-resume')) {
    await verifyGenerationResume({ app, page, lib, restart: async () => {
      await app.close()
      app = await launchApp()
      page = await app.firstWindow()
      page.on('pageerror', error => pageErrors.push(error.message))
      await page.waitForURL(url => url.pathname.endsWith('/index.html'), { waitUntil: 'domcontentloaded' })
      await page.addInitScript(blockLibraryPopup)
      await page.evaluate(blockLibraryPopup)
      await page.evaluate(() => { location.hash = '/studio?projectId=drama-ui-test' })
      return { app, page }
    } })
    assert.deepEqual(pageErrors, [])
    return
  }
  if (process.argv.includes('--window-selection')) {
    await page.setViewportSize({ width: 1258, height: 780 })
    await page.getByRole('button', { name: '全剧资产库', exact: true }).click()
    await lib.getByRole('button', { name: '导入已有工作稿', exact: true }).click()
    await lib.locator('.drama-file input').setInputFiles(exampleJson)
    await lib.getByRole('button', { name: '铺入资产库', exact: true }).click()
    await lib.getByRole('button', { name: '最大化资产库', exact: true }).click()
    await lib.getByRole('button', { name: '还原资产库窗口', exact: true }).waitFor()
    await verifyLibraryTopSelection(lib)
    await verifyLibraryToolbar(lib, temp)
    assert.deepEqual(pageErrors, [])
    console.log('Verified maximized library heading and search selection.')
    return
  }
  if (process.argv.includes('--prompt-language') || process.argv.includes('--saved-card-prompts')) {
    const { verifyPromptLanguage, verifySavedCardPrompts } = await import('./drama-prompt-language.mjs')
    if (process.argv.includes('--saved-card-prompts')) await verifySavedCardPrompts({ app, page, lib, defaultDirectory, directSend: process.argv.includes('--direct-send'), unedited: process.argv.includes('--unedited') })
    else await verifyPromptLanguage({ app, page, lib })
    assert.deepEqual(pageErrors, [])
    return
  }
  if (process.argv.includes('--candidate-review')) {
    const { verifyCandidateReview } = await import('./drama-candidate-review.mjs')
    await verifyCandidateReview({ page, lib, exampleJson })
    assert.deepEqual(pageErrors, [])
    return
  }
  if (process.argv.includes('--candidate-removal')) {
    const { verifyCandidateRemoval } = await import('./drama-candidate-removal.mjs')
    await verifyCandidateRemoval({ page, lib, exampleJson })
    assert.deepEqual(pageErrors, [])
    return
  }
  if (process.argv.includes('--scene-supplements')) {
    const { verifySceneSupplements } = await import('./drama-scene-supplements.mjs')
    await verifySceneSupplements({ app, page, lib, exampleJson, script: readExample('txt').toString('utf8') })
    assert.deepEqual(pageErrors, [])
    return
  }
  if (process.argv.includes('--script-import')) {
    await verifyScriptImport({ app, page, lib, temp, exampleJson })
    assert.deepEqual(pageErrors, [])
    const checkpoint = () => page.evaluate(() => window.oxlycDesktop.dramaAssets.readDraft('drama-ui-test'))
    const saved = await checkpoint()
    assert.ok(saved.value.segmentChat.threadId)
    await app.close()
    app = await launchApp()
    page = await app.firstWindow()
    await page.waitForURL(url => url.pathname.endsWith('/index.html'), { waitUntil: 'domcontentloaded' })
    await page.addInitScript(blockLibraryPopup)
    await page.evaluate(blockLibraryPopup)
    await page.evaluate(() => { location.hash = '/studio?projectId=drama-ui-test' })
    await page.getByRole('button', { name: '查看暂存拆解', exact: true }).click()
    await page.getByRole('button', { name: '继续第 1 段', exact: true }).waitFor()
    assert.deepEqual(await checkpoint(), saved)
    console.log('Verified the saved script, current segment and chat ID after a full desktop restart.')
    return
  }
  if (process.argv.includes('--outfit-references')) {
    await verifyOutfitReferences({ app, page, lib, exampleJson, root, temp })
    assert.deepEqual(pageErrors, [])
    return
  }
  if (process.argv.includes('--writing-cards')) {
    await verifyWritingCards({ app, page, lib, temp, sample, root })
    assert.deepEqual(pageErrors, [])
    return
  }
  if (process.argv.includes('--batch-references')) {
    await page.getByRole('button', { name: '全剧资产库', exact: true }).click()
    await verifyBatchReferences({ app, page, lib, exampleJson, root, temp })
    assert.deepEqual(pageErrors, [])
    return
  }
  if (process.argv.includes('--turnaround')) {
    await page.getByRole('button', { name: '全剧资产库', exact: true }).click()
    await lib.getByRole('button', { name: '导入已有工作稿', exact: true }).click()
    await lib.locator('.drama-file input').setInputFiles({ name: 'sample.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(sample)) })
    await lib.getByRole('button', { name: '铺入资产库', exact: true }).click()
    await verifyDramaTurnaround(app, page, lib, writingReference, temp, { openSceneEditor, openOverview })
    assert.deepEqual(pageErrors, [])
    return
  }
  if (process.argv.includes('--generation-close')) {
    await verifyGenerationClose({ app, page, lib, sample })
    assert.deepEqual(pageErrors, [])
    return
  }
  assert.equal(await page.locator('.canvas-scene-switcher').getByRole('button', { name: /写词 Skill|全剧资产库/ }).count(), 0)
  const dramaActions = page.locator('.workbench-drama-actions')
  assert.equal(await dramaActions.getByRole('button', { name: /写词 Skill/ }).count(), 0)
  await dramaActions.getByRole('button', { name: '全剧资产库', exact: true }).click()
  const management = lib.locator('details.drama-management')
  const managementTrigger = management.locator(':scope > summary')
  const libraryAction = async name => {
    await managementTrigger.waitFor()
    const button = lib.getByRole('button', { name, exact: true })
    if (!await button.isVisible()) await managementTrigger.click()
    await button.click()
  }
  await libraryAction('项目写词设置')
  const projectSettings = lib.getByRole('region', { name: '项目写词设置', exact: true })
  const freshSelector = projectSettings.getByRole('radiogroup', { name:'项目生图写词 Skill', exact:true })
  await freshSelector.getByRole('radio', {name:'总表默认规则', checked:true}).waitFor()
  const firstInstall = await page.evaluate(() => window.oxlycDesktop.dramaAssets.listWritingSkills('drama-ui-test'))
  assert.equal(path.resolve(firstInstall.directory), path.resolve(defaultDirectory))
  assert.deepEqual(firstInstall.entries.map(row => row.fileName), ['cinematic-director'])
  assert.equal(firstInstall.projectDefault, '')
  assert.equal(await freshSelector.getByRole('radio', {checked:true}).inputValue(), firstInstall.projectDefault)
  const starterId = firstInstall.entries[0].id
  const bundledRules = await page.evaluate(id => window.oxlycDesktop.dramaAssets.promptSkill('drama-ui-test', id), starterId)
  for (const section of ['docs/philosophy.md', 'modules/character_dna.md', 'templates/portrait.md']) assert.ok(bundledRules.rules.includes(section))
  await projectSettings.getByText('Skill 说明与目录', {exact:true}).click()
  await projectSettings.getByRole('button', {name:'打开目录',exact:true}).click()
  assert.equal(path.resolve(await app.evaluate(() => globalThis.dramaOpenedDirectory)), path.resolve(defaultDirectory))
  const portraitTemplate = path.join(defaultDirectory, 'cinematic-director', 'templates', 'portrait.md')
  writeFileSync(portraitTemplate, readFileSync(portraitTemplate, 'utf8') + '\n首装后自定义人像镜头。\n')
  const editedRules = await page.evaluate(id => window.oxlycDesktop.dramaAssets.promptSkill('drama-ui-test', id), starterId)
  assert.match(editedRules.rules, /首装后自定义人像镜头/u)
  assert.notEqual(editedRules.fingerprint, bundledRules.fingerprint)
  console.log('Verified fresh user directory, ready-to-use bundled director, open-folder target and editable templates.')
  await app.evaluate((_e,dir) => { globalThis.dramaFixtureDirectory = dir }, writingDirectory)
  await projectSettings.getByRole('button', { name: '更换目录' }).click()
  const projectSkill = lib.getByRole('radiogroup', { name: '项目生图写词 Skill', exact: true })
  const localGroup = projectSkill.getByRole('group', {name:'写词目录', exact:true})
  const localSkills = localGroup.getByRole('radio')
  const storyboardChoice = localGroup.getByRole('radio', {name:/分镜\.skill/u})
  await storyboardChoice.waitFor()
  assert.equal(await localSkills.count(), 3)
  const ids = await localSkills.evaluateAll(options => options.map(option => option.value))
  assert.equal(new Set(ids).size, 3)
  assert.ok(await projectSkill.getByRole('radio', {name:'总表默认规则', exact:true}).isChecked())
  assert.equal(await localGroup.getByRole('radio', {name:'cinematic-director', exact:true}).isChecked(), false)
  const chosenId = await storyboardChoice.inputValue()
  await storyboardChoice.check()
  await projectSettings.getByRole('button', { name: '保存项目默认' }).click()
  await projectSettings.waitFor({ state:'detached' })
  await libraryAction('项目写词设置')
  await localGroup.getByRole('radio', {name:/分镜\.skill/u, checked:true}).waitFor()
  const readLiveSkill = () => page.evaluate(id => window.oxlycDesktop.dramaAssets.promptSkill('drama-ui-test', id), chosenId)
  const originalRule = await readLiveSkill()
  assert.match(originalRule.rules, /按旧版分镜规则写词/)
  const syncedFile = path.join(writingDirectory, '新增样式.skill')
  const syncedOption = localGroup.getByRole('radio', {name:/新增样式\.skill/u})
  writeFileSync(syncedFile, directorPackage('同步目录新增的写词规则'))
  await syncedOption.waitFor({state:'attached'})
  assert.equal(await localSkills.count(), 4)
  unlinkSync(syncedFile)
  await syncedOption.waitFor({state:'detached'})
  assert.equal(await localSkills.count(), 3)
  assert.equal(await projectSkill.getByRole('radio', {checked:true}).inputValue(), chosenId)
  writeFileSync(liveSkill, directorPackage('按新版分镜规则写词'))
  const changedRule = await readLiveSkill()
  assert.notEqual(originalRule.fingerprint, changedRule.fingerprint)
  assert.match(changedRule.rules, /按新版分镜规则写词/)
  await projectSkill.getByRole('radio', {name:'总表默认规则', exact:true}).check()
  await projectSettings.getByRole('button', { name: '保存项目默认' }).click()
  await projectSettings.waitFor({ state: 'detached' })
  await page.waitForFunction(async () => await window.oxlycDesktop.dramaAssets.getWritingDefault('drama-ui-test') === '')
  await app.evaluate(() => { delete globalThis.dramaFixtureDirectory })
  console.log('Verified canvas writing settings, three same-name sources, live package replacement and the empty library project default.')
  await lib.getByRole('button', {name:'分析剧本',exact:true}).click()
  const sourcePicker = lib.getByRole('region', {name:'选择本次拆解方式'})
  await sourcePicker.waitFor()
  const changeSource = sourcePicker.getByRole('button', {name:'更换拆解方式'})
  if (await changeSource.isVisible()) await changeSource.click()
  await sourcePicker.getByRole('group', { name: /^拆解\s*智能体$/u }).getByRole('button', {name:/Codex/u}).waitFor()
  await sourcePicker.getByRole('searchbox').fill('shared-test-model')
  const availableApis = sourcePicker.getByRole('group', {name:'文本模型 API'})
  await availableApis.getByRole('button', {name:/验收连接 B/}).click()
  assert.equal(await availableApis.getByRole('button').count(), 2)
  await lib.getByRole('textbox', {name:'剧本原文',exact:true}).fill(readExample('txt').toString('utf8'))
  await lib.getByRole('button', {name:'开始分析',exact:true}).click()
  await lib.getByRole('heading', {name:'核对分析结果'}).waitFor()
  assert.deepEqual(await app.evaluate(()=>globalThis.dramaApiCalls),
    ['01','02','03','04'].map(sc => ({sc, vendor:'drama-fixture-b'})))
  await lib.getByRole('region',{name:'用全场次总表拆剧本'}).getByRole('button',{name:'关闭',exact:true}).click()
  console.log('Verified all nine assistant cards and full analysis with a selected same-name catalog API.')
  const reportCard = lib.getByRole('article', { name: '全剧总表' })
  const restoreReportCard = management.getByRole('button', { name: '恢复总表卡片', exact: true })
  const reopenLibrary = async () => {
    await lib.getByRole('button', { name: '关闭全剧资产库', exact: true }).click()
    await lib.waitFor({ state: 'detached' })
    await page.getByRole('button', { name: '全剧资产库', exact: true }).click()
  }
  const upload = async () => {
    await libraryAction('导入已有工作稿')
    await lib
      .locator('.drama-file input')
      .setInputFiles({ name: 'input.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(sample)) })
    await lib.getByRole('button', { name: '铺入资产库', exact: true }).click()
    await lib.locator('.drama-shade').waitFor({ state: 'hidden' })
    await openOverview(lib)
  }
  // An HTML-only library matches the zero-scene report shown in the user's screenshot.
  await libraryAction('导入已有工作稿')
  await lib.locator('.drama-file input').setInputFiles({
    name: '独立总表.html', mimeType: 'text/html', buffer: Buffer.from('<h1>独立总表验收</h1>'),
  })
  const htmlReader = lib.frameLocator('.drama-original iframe')
  const closeHtml = lib.locator('.drama-original').getByRole('button', { name: '返回资产库' })
  await htmlReader.getByRole('heading', { name: '独立总表验收' }).waitFor()
  await closeHtml.click()
  await reportCard.getByText('0 场 · 已选图 0 / 0', { exact: true }).waitFor()
  await reportCard.getByRole('button', { name: '隐藏总表卡片' }).click()
  await managementTrigger.click()
  await restoreReportCard.waitFor()
  assert.equal(await reportCard.count(), 0)
  await managementTrigger.click()
  await reopenLibrary()
  await managementTrigger.click()
  await restoreReportCard.waitFor()
  await overview(lib).waitFor()
  assert.equal(await overview(lib).getByRole('article').count(), 0)
  await lib.getByRole('button', { name: '查看总表', exact: true }).click()
  await htmlReader.getByRole('heading', { name: '独立总表验收' }).waitFor()
  await closeHtml.click()
  await managementTrigger.click()
  await restoreReportCard.click()
  await reportCard.waitFor()
  await upload()
  assert.equal(await overview(lib).getByRole('article').count(), 4)
  await lib.locator('.drama-report-card strong').dblclick()
  const report = lib.locator('.drama-report-layer')
  await report.getByRole('button', { name: '按场查看', exact: true }).click()
  await report.getByRole('button', { name: '1-2 · 空镜', exact: true }).click()
  await report.getByRole('button', { name: '在资产库看本场', exact: true }).click()
  assert.equal(
    await lib
      .locator('.drama-name')
      .allTextContents()
      .then((n) => n.join('|')),
    '候车室',
  )
  await lib.getByRole('combobox', { name: '筛选场次' }).selectOption('')
  const candidateUrl = await verifyDramaTurnaround(app, page, lib, writingReference, temp, { openSceneEditor, openOverview })
  await lib.getByRole('button', {name:'关闭资产详情', exact:true}).click()
  await openOverview(lib)
  await lib.getByRole('group', {name:'资产分类'}).getByRole('button', {name:/^全部/}).click()
  const assetSnapshot = () => lib.locator('.drama-card[id]').evaluateAll(cards => cards.map(card => ({
    id: card.id,
    name: card.querySelector('.drama-name').textContent,
    scenes: card.querySelector('.drama-tags').textContent,
    image: card.querySelector('.drama-art img')?.getAttribute('src') || '',
  })))
  const confirmedAssets = await assetSnapshot()
  assert.equal(confirmedAssets.length, 3)
  assert.ok(confirmedAssets.find(asset => asset.name === '林岚（已确认）')?.image)
  await reportCard.click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('Delete')
  await managementTrigger.click()
  await restoreReportCard.waitFor()
  assert.equal(await reportCard.count(), 0)
  assert.deepEqual(await assetSnapshot(), confirmedAssets)
  await reopenLibrary()
  await openOverview(lib)
  await managementTrigger.click()
  await restoreReportCard.waitFor()
  assert.deepEqual(await assetSnapshot(), confirmedAssets)
  await upload()
  assert.equal(await reportCard.count(), 0)
  assert.deepEqual(await assetSnapshot(), confirmedAssets)
  await libraryAction('恢复总表卡片')
  await reportCard.waitFor()
  await overviewCard(lib, '林岚（已确认）').waitFor()
  await generateMissingForProject(lib, confirmedAssets.length)
  await lib.getByRole('region', { name: '批量出图计划' }).getByRole('button', { name: '更多设置', exact: true }).click()
  writeFileSync(path.join(writingDirectory, '印刷色稿.skill'), zipSync({
    'SKILL.md': Buffer.from('---\nname: print-process\ndescription: 用于印刷平面的设计规则\n---\n见 references/ink.md'),
    'references/ink.md': Buffer.from('使用青色圆点表达材质。车票分两段写材质与留白，单列负向词以排除镜面高光。候车室只给一句成品。'),
    'references/unused.md': Buffer.from('UNRELATED-ARCHIVE-FIXTURE'),
  }))
  await verifyWritingConfirmation({ app, page, lib, url: candidateUrl, temp, openSceneEditor })
  await openOverview(lib)
  const searchBoard = lib.getByRole('searchbox', { name: '搜索资产', exact: true })
  await searchBoard.fill('无此资产及场次')
  await lib.getByRole('button', { name: '清除筛选', exact: true }).click()
  assert.equal(await searchBoard.inputValue(), '')
  await reportCard.getByRole('button', { name: '打开全屏总表' }).click()
  await report.getByRole('button', { name: '资产清单', exact: true }).click()
  await report.locator('.dr-report-card .drama-preview-picture').first().click()
  const reportImage = page.locator('.image-preview-dialog[role="dialog"]')
  assert.equal(await reportImage.count(), 0)
  await page.keyboard.press('Space')
  await reportImage.waitFor()
  await page.keyboard.press('Escape')
  await reportImage.waitFor({ state: 'hidden' })
  await report.getByRole('button', { name: '导出离线网页' }).click()
  await page.waitForFunction(() => document.querySelector('.drama-notice')?.textContent?.includes('已导出'))
  assert.match(readFileSync(path.join(temp, 'report.html'), 'utf8'), /林岚（已确认）/)
  assert.match(readFileSync(path.join(temp, 'report.html'), 'utf8'), /data:image\/png;base64,/)
  await page.keyboard.press('Escape')
  await libraryAction('导入已有工作稿')
  await lib
    .locator('.drama-file input')
    .setInputFiles({
      name: '原版总表.html',
      mimeType: 'text/html',
      buffer: Buffer.from('<html><body><h1>原版总表验收</h1></body></html>'),
    })
  await page.frameLocator('.drama-original iframe').getByRole('heading', { name: '原版总表验收' }).waitFor()
  await lib.locator('.drama-original').getByRole('button', { name: '返回资产库' }).click()
  await lib.getByRole('button', { name: '关闭全剧资产库', exact: true }).click()
  await lib.waitFor({ state: 'detached' })
  assert.equal(await currentSceneName(page).textContent(), '1-1')
  await page.getByRole('button', { name: '全剧资产库', exact: true }).click()
  await openOverview(lib)
  await overviewCard(lib, '林岚（已确认）').waitFor()
  {
    const legacyFile = process.env.DOPI_DRAMA_EXAMPLES ? 'project_data.json' : 'legacy-synthetic.json'
    for (const [file, count, scenes] of [['末班车.json', 9, 4], [legacyFile, 60, 20]]) {
      await libraryAction('导入已有工作稿')
      const sampleFile = process.env.DOPI_DRAMA_EXAMPLES ? path.join(process.env.DOPI_DRAMA_EXAMPLES, file)
        : { name: file, mimeType: 'application/json', buffer: Buffer.from(originalZip['drama-master-table/assets/example/' + file]) }
      await lib.locator('.drama-file input').setInputFiles(sampleFile)
      await lib.getByRole('button', { name: '铺入资产库', exact: true }).click()
      await lib.locator('.drama-shade').waitFor({state:'hidden'})
      await openOverview(lib)
      assert.equal(await lib.locator('.drama-name').count(), count)
      assert.equal(await lib.getByRole('combobox', {name:'筛选场次'}).locator('option').count(), scenes + 1)
      console.log('Verified original skill example:',file,count,'assets,',scenes,'scenes')
    }
  }
  // Use a fresh project so prior imported images and names cannot mask mistakes in the original workflow.
  await lib.getByRole('button', { name: '关闭全剧资产库', exact: true }).click()
  const projectScript = readExample('txt').toString('utf8')
  await page.evaluate(async script => {
    await window.oxlycDesktop.projects.create({ id: 'drama-original-test', name: '原版总表验收', payload: {
      generationCanvas: { nodes: [], edges: [], groups: [], selectedNodeIds: [] },
      workbenchDocument: { version: 1, title: '末班车', contentJson: { type: 'doc',
        content: script.trim().split(/\r?\n/).filter(Boolean).map(text => ({ type: 'paragraph', content: [{ type: 'text', text }] })) }, updatedAt: Date.now() },
    } })
    localStorage.setItem('oxlyc:canvas-assistant:v1:' + JSON.stringify(['drama-original-test', 'canvas-1-1']), JSON.stringify({ mode: 'native', agent: 'codex' }))
    location.hash = '/studio'
  }, projectScript)
  await page.reload()
  await page.locator('[data-project-card]').filter({ hasText: '原版总表验收' }).locator('.library-project-cover').click()
  await page.locator('.workbench-shell__body[aria-busy="false"]').waitFor()
  await page.getByRole('button', { name: '画布', exact: true }).click()
  await page.locator('.generation-canvas-v2__stage').hover()
  await page.getByRole('button', { name: '全剧资产库', exact: true }).click()

  const form = lib.getByRole('region', { name: '用全场次总表拆剧本' })
  const showAnalysisSettings = () => form.getByText('分析设置', { exact: true }).click()
  const assertSimpleForm = async () => {
    await form.waitFor()
    assert.equal(await form.getByRole('combobox').count(), 0)
    assert.equal(await form.getByRole('button', { name: '另起拆解' }).count(), 0)
  }
  const importOriginal = async (expectProjectText = false) => {
    await libraryAction('分析剧本')
    await assertSimpleForm()
    if (expectProjectText) assert.match(await form.getByRole('textbox', { name: '剧本原文', exact: true }).inputValue(), /SC01/u)
    await lib.getByText('已有工作稿', { exact: true }).click()
    await lib.getByLabel('原版工作稿 JSON', { exact: true }).setInputFiles(exampleJson)
    await form.getByText('对照剧本原文（选填）', { exact: true }).click()
    await lib.getByLabel('校核用剧本原文', { exact: true }).fill(readExample('txt').toString('utf8'))
    await lib.getByRole('button', { name: '校核并预览', exact: true }).click()
    await lib.getByRole('button', { name: '铺入资产库', exact: true }).click()
    await lib.locator('.drama-shade').waitFor({ state: 'hidden' })
    await openOverview(lib)
  }
  const openOriginal = async () => {
    await lib.locator('.drama-report-card strong').dblclick()
    const frame = page.frameLocator('iframe[title="原版全剧总表阅读器"]')
    await frame.locator('#directory .entry').first().waitFor()
    return frame
  }
  await importOriginal(true)
  await verifyLibraryWindow(page, lib, reopenLibrary, temp)
  const allCards = lib.locator('.drama-card[id]')
  const nodeIds = await allCards.evaluateAll(cards => cards.map(card => card.id).sort())
  assert.equal(nodeIds.length, 9)
  assert.equal(new Set(nodeIds).size, 9)
  assert.equal(await lib.getByRole('combobox', { name: '筛选场次' }).locator('option').count(), 5)
  await verifyCharacterWardrobe(lib)
  await verifyFilteredAssetList(lib)
  await lib.getByRole('button', { name: '人物关系', exact: true }).click()
  const graph = lib.getByRole('region', { name: '人物关系', exact: true })
  await graph.getByRole('combobox', { name: '聚焦人物', exact: true }).selectOption('LIN')
  await graph.getByRole('button', { name: '查看与周叔的关系依据 · 交票', exact: true }).click()
  await graph.getByText('平静地把一张缺角的红车票递给她', { exact: true }).waitFor()
  await graph.getByText('周叔 → 林岚', { exact: true }).waitFor()
  await graph.getByRole('combobox', { name: '关系类型', exact: true }).selectOption('scene')
  await graph.getByRole('combobox', { name: '关系图场次' }).selectOption('02')
  await graph.getByRole('button', { name: '聚焦人物 周叔', exact: true }).press('Enter')
  await graph.getByRole('button', { name: '聚焦人物 林岚', exact: true }).press('Enter')
  await graph.getByRole('button', { name: '造型', exact: true }).click()
  await graph.getByRole('button', { name: /^林岚02/ }).click()
  const inspectorName = lib.locator('.drama-inspector').getByLabel('资产名称', { exact: true })
  assert.equal(await inspectorName.inputValue(), '林岚02')
  const originalLookName = await lib.locator('.drama-look-select[aria-pressed="true"]').getAttribute('aria-label')
  await lib.locator('.drama-look-select[aria-pressed="false"]').first().click()
  assert.notEqual(await inspectorName.inputValue(), '林岚02')
  await lib.getByRole('button', { name: originalLookName, exact: true }).click()
  assert.equal(await inspectorName.inputValue(), '林岚02')
  await lib.getByRole('button', { name: '关闭资产详情' }).click()
  await openOverview(lib)

  const reader = await openOriginal()
  await reader.locator('button[data-view=scene]').click()
  await reader.locator('#directory .entry').filter({ hasText: '赶车' }).click()
  assert.match(await reader.locator('#selected-title').innerText(), /赶车/)
  await reader.locator('article.record[data-scene="02"] [data-dopi-action=generate]').first().click()
  const batch = lib.getByRole('region', { name: '批量出图计划' })
  const batchSkill = batch.getByRole('group', {name:'本批生图写词 Skill', exact:true})
  const follows = batchSkill.getByRole('radio', {name:'跟随项目', exact:true})
  await follows.waitFor()
  assert.equal(await follows.isChecked(), true)
  const projectWritingDefault = () => page.evaluate(() => window.oxlycDesktop.dramaAssets.getWritingDefault('drama-original-test'))
  const inheritedSkill = await projectWritingDefault()
  const packagedSkill = batchSkill.locator('[data-skill-id="'+chosenId+'"]').getByRole('radio')
  await packagedSkill.click()
  assert.equal(await projectWritingDefault(), inheritedSkill)
  await batchSkill.getByRole('radio', {name:'直接使用资产卡现有提示词', exact:true}).click()
  assert.equal(await projectWritingDefault(), inheritedSkill)
  await verifyLibraryImageParameters(page, lib, batch)
  const assetSelection = batch.locator('details').filter({ has: page.locator('summary', { hasText: '选择资产' }) })
  await assetSelection.getByText('选择资产（4 项）', { exact: true }).click()
  // The wet costume in scene 02 adds the approved dry-costume source to the plan.
  await batch.getByRole('button', { name: '预览提示词', exact: true }).waitFor()
  await app.evaluate(() => { globalThis.dramaWritingError = 'profile_mismatch' })
  await packagedSkill.click()
  await batch.getByRole('button', { name: '预览提示词', exact: true }).click()
  const writingError = batch.getByRole('alert').filter({ hasText: '图片任务尚未提交' })
  await writingError.waitFor()
  for (const assetChoice of await assetSelection.getByRole('checkbox').all()) await assetChoice.uncheck()
  await writingError.waitFor({ state: 'hidden' })
  await batch.getByText('请先勾选要生成的资产。', { exact: true }).waitFor()
  assert.equal(await batch.getByRole('button', { name: '预览提示词', exact: true }).isDisabled(), true)
  await app.evaluate(() => { delete globalThis.dramaWritingError })
  await batch.getByRole('button', { name: '关闭', exact: true }).click()
  await reader.locator('article.record[data-scene="02"] [data-dopi-action=filter]').first().click()
  await page.locator('iframe[title="原版全剧总表阅读器"]').waitFor({ state: 'hidden' })
  assert.equal(await lib.getByRole('combobox', { name: '筛选场次' }).inputValue(), '02')
  assert.equal(await allCards.count(), 4)
  await lib.getByRole('combobox', { name: '筛选场次' }).selectOption('')

  const assetsReader = await openOriginal()
  // On reopen the reader first restores the active scene from the parent.
  await assetsReader.locator('#selected-title').filter({ hasText: '赶车' }).waitFor()
  await assetsReader.locator('button[data-view=assets]').click()
  const locate = assetsReader.locator('#asset-0 [data-dopi-action=locate]')
  await locate.click()
  await page.locator('iframe[title="原版全剧总表阅读器"]').waitFor({ state: 'hidden' })
  await lib.getByRole('button', { name: '详情', pressed: true, exact: true }).waitFor()
  await lib.getByRole('button', { name: '管理资产', exact: true }).click()
  assert.equal(await inspectorName.inputValue(), '林岚01')
  await lib.getByRole('button', { name: '关闭资产详情' }).click()
  await openOverview(lib)
  assert.equal(await lib.locator('.drama-card.is-selected .drama-name').textContent(), '林岚01')
  await generateMissingForProject(lib, nodeIds.length)
  const pauseForPortrait = batch.getByRole('checkbox', { name: /^人物底图先选定稿/ })
  if (await pauseForPortrait.count()) await pauseForPortrait.uncheck()
  await batch.locator('summary').filter({ hasText: '生成顺序' }).click()
  await batch.getByRole('heading', { name: '第 2 批 · 参考图就绪后', exact: true }).waitFor()
  await batch.locator('.node-inline-composer__model').click()
  await lib.locator('.drama-parameter-popovers').getByRole('option', { name: /参数验收 Midjourney/ }).click()
  await batch.getByRole('button', { name: '核对生成清单', exact: true }).click()
  const manifest = lib.getByRole('region', { name: '核对生成清单', exact: true })
  const independently = manifest.getByRole('checkbox', { name: /未指定同角色底图/ })
  const submitBatch = manifest.getByRole('button', { name: /^确认生成 \d+ 项$/ })
  await independently.waitFor()
  const estimated = (await manifest.getByRole('heading', { name: /每项 4 张/ }).innerText()).match(/本次生成 (\d+) 项 · 每项 4 张 · 预计 (\d+) 张/)
  assert.ok(estimated && Number(estimated[2]) === Number(estimated[1]) * 4)
  assert.ok(await submitBatch.isDisabled())
  await independently.check()
  assert.ok(await submitBatch.isEnabled())
  await manifest.getByRole('button', { name: '关闭', exact: true }).click()
  await lib.getByRole('button', { name: '查看生成清单', exact: true }).click()
  assert.ok(await submitBatch.isDisabled())
  await manifest.screenshot({ path: path.join(temp, 'project-generation-manifest.png') })
  await manifest.getByRole('button', { name: '返回调整', exact: true }).click()
  await batch.getByRole('button', { name: '关闭', exact: true }).click()
  await batchActions(lib).getByRole('button', { name: '退出批量', exact: true }).click()
  await importOriginal()
  assert.deepEqual(await allCards.evaluateAll(cards => cards.map(card => card.id).sort()), nodeIds)
  const details = await openSceneEditor(lib, '01', '林岚01')
  await details.getByRole('region', { name: '角色状态' }).waitFor()
  // Keep the asset name copyable while the inspector's category label stays non-selectable.
  assert.equal(await details.locator('.inspector-kind').evaluate(el => getComputedStyle(el).userSelect), 'none')
  assert.equal(await details.locator('h2').evaluate(el => getComputedStyle(el).userSelect), 'text')
  assert.equal(await details.getByLabel('资产名称').evaluate(el => getComputedStyle(el).userSelect), 'text')
  assert.equal(await details.locator('textarea:visible').count(), 0)
  await details.getByRole('button', { name: '编辑用词', exact: true }).click()
  await details.locator('.inspector-prompt-editor textarea').fill('定稿校核用词 · 保留齐耳短发')
  await lib.getByRole('button', { name: '保存修改', exact: true }).click()
  await lib.getByRole('button', { name: '保存修改', exact: true }).waitFor({ state: 'hidden' })
  await details.getByRole('button', { name: '添加候选图', exact: true }).click()
  await details.getByLabel('上传本地文件', { exact: true }).setInputFiles({
    name: '定妆图.png', mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jrWQAAAAASUVORK5CYII=', 'base64'),
  })
  await lib.locator('.inspector-history button[aria-pressed]').first().click()
  await page.waitForFunction(() => document.querySelector('.inspector-selected')?.naturalWidth === 1)
  await lib.getByRole('button', { name: '关闭资产详情' }).click()
  await importOriginal()
  const gallery = await openOriginal()
  await gallery.locator('button[data-view=assets]').click()
  const selectedImage = gallery.locator('#asset-0 .dopi-report-media img')
  await selectedImage.waitFor()
  await selectedImage.evaluate(async image => { await image.decode() })
  assert.equal(await selectedImage.evaluate(image => image.naturalWidth), 1)
  await lib.getByRole('button', { name: '导出离线 HTML' }).click()
  await page.waitForFunction(() => document.querySelector('.drama-notice')?.textContent?.includes('已导出含定稿图片'))
  const originalExport = readFileSync(path.join(temp, 'report.html'), 'utf8')
  assert.match(originalExport, /data:image\/png;base64,/)
  assert.match(originalExport, /定稿校核用词 · 保留齐耳短发/)
  assert.doesNotMatch(originalExport, /<button[^>]*data-dopi-action/)
  await lib.getByRole('button', { name: '返回资产库', exact: true }).click()
  // Import a real writing package with an image and a nested rule through the script workflow.
  await app.evaluate(()=>{globalThis.dramaCanvasUsage=[{agent:'codex',purpose:'canvas'},{agent:'qoder',purpose:'canvas'}]})
  await libraryAction('分析剧本')
  await assertSimpleForm()
  const busyCodex = sourcePicker.getByRole('button',{name:/Codex.*另开会话/})
  await busyCodex.waitFor()
  assert.equal(await busyCodex.getAttribute('aria-pressed'), 'false')
  assert.equal(await form.getByRole('button',{name:'开始分析',exact:true}).isDisabled(), true)
  assert.equal(await sourcePicker.getByRole('button',{name:/Qoder.*等待空闲/}).isDisabled(), true)
  await busyCodex.click()
  assert.equal(await sourcePicker.getByRole('button',{name:/Codex.*已选独立拆解会话/}).getAttribute('aria-pressed'), 'true')
  await showAnalysisSettings()
  const promptSelector = lib.getByRole('radiogroup', { name: '提示词 Skill', exact: true })
  assert.equal(await promptSelector.getByRole('radio', {checked:true}).inputValue(), 'project:default')
  await form.getByRole('button', {name:'导入文件夹', exact:true}).click()
  const imported = promptSelector.getByRole('radio', {name:writingSkillName, checked:true, exact:true})
  await imported.waitFor()
  const writingSkillId = await imported.inputValue()
  assert.match(writingSkillId, /^user:/)
  await form.locator('.drama-skill-list').screenshot({path:path.join(temp, 'writing-skills.png')})
  await lib.getByLabel('补入新场次，沿用已有资产与提示词').uncheck()
  await lib.getByLabel('剧本原文', { exact: true }).fill(readExample('txt').toString('utf8'))
  await lib.getByRole('button', { name: '开始分析', exact: true }).click()
  await form.getByText('剧本已保存，第 1 段尚未完成', { exact: true }).waitFor()
  await app.evaluate(()=>{globalThis.dramaCanvasUsage=[]})
  await page.reload()
  await page.getByRole('button', { name: '查看暂存拆解', exact: true }).waitFor()
  await page.getByRole('button', { name: '全剧资产库', exact: true }).click()
  await lib.getByRole('button', { name: '继续上次分析', exact: true }).click()
  await form.getByText('剧本已保存，第 1 段尚未完成', { exact: true }).waitFor()
  await assertSimpleForm()
  assert.equal(await form.getByRole('textbox').count(), 0)
  await form.getByRole('button', { name: '继续第 1 段', exact: true }).click()
  await form.getByText('已收到第 1 段工作稿', { exact: true }).waitFor()
  const callsBeforeLocalReview = readFileSync(receipts, 'utf8')
  await form.getByRole('button', { name: '本地校核并保存本段' }).click()
  await form.getByRole('alert').filter({ hasText: '测试待核对引文' }).waitFor()
  await form.getByText(/查看已交付的 \d+ 条资产提示词/).waitFor()
  const localSegment = scenePayload(withRelationship, '01')
  await form.getByLabel('读取本段 JSON 文件').setInputFiles({ name: '第一段.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(localSegment)) })
  await page.waitForFunction(() => !document.querySelector('textarea[aria-label="本段工作稿正文"]')?.value.includes('测试待核对引文'))
  await form.getByRole('button', { name: '本地校核并保存本段' }).click()
  await form.getByText('已暂存 1 / 4 段', { exact: true }).waitFor()
  assert.equal(readFileSync(receipts, 'utf8'), callsBeforeLocalReview)
  await form.getByRole('button', { name: '继续第 2 段', exact: true }).click()
  await lib.getByRole('alert').filter({ hasText: '模拟连接中断' }).waitFor()
  const savedRun = await page.evaluate(async () => (await window.oxlycDesktop.dramaAssets.readDraft('drama-original-test')).value)
  assert.equal(savedRun.promptSkillId, writingSkillId)
  const writingProfile = savedRun.draft.raw.meta.prompt_profile
  assert.equal(writingProfile.mode, 'external')
  assert.equal(writingProfile.source, writingSkillName)
  assert.match(writingProfile.fingerprint, /^[a-f\d]{64}$/u)
  await lib.getByRole('region', { name: '用全场次总表拆剧本' }).getByRole('button', { name: '关闭', exact: true }).click()
  await lib.getByRole('button', { name: '关闭全剧资产库', exact: true }).click()
  await page.getByRole('button', { name: '全剧资产库', exact: true }).click()
  await libraryAction('分析剧本')
  await lib.getByText('已暂存 1 / 4 段', { exact: true }).waitFor()
  await assertSimpleForm()
  await showAnalysisSettings()
  assert.equal(await imported.inputValue(), writingSkillId)
  assert.ok(await imported.isDisabled())
  await lib.getByRole('button', { name: '继续第 2 段', exact: true }).click()

  const sceneRequests = () => readFileSync(receipts, 'utf8').trim().split('\n').map(line => JSON.parse(line))
  const background = async () => {
    await lib.getByRole('button', { name: '后台运行', exact: true }).click()
    await lib.waitFor({ state: 'hidden' })
    await page.locator('.generation-canvas-v2__stage').hover()
  }
  const currentRevision = () => page.evaluate(async () =>
    (await window.oxlycDesktop.dramaAssets.read('drama-original-test')).revision)

  await lib.getByText('模拟助手正在思考 · SC02', { exact: true }).waitFor()
  await background()
  await page.getByRole('button', { name: '查看拆解进度', exact: true }).click()
  await lib.getByText('模拟助手正在思考 · SC02', { exact: true }).waitFor()
  assert.deepEqual(sceneRequests().map(call => call.sc), ['01', '01', '02', '02'])
  await lib.getByRole('button', { name: '暂停拆解', exact: true }).click()
  await sourcePicker.getByRole('button', { name: '更换拆解方式', exact: true }).click()
  await sourcePicker.getByRole('button', {name:/MiniMax Code/}).click()
  await lib.getByRole('button', { name: '继续第 2 段', exact: true }).click()
  await lib.getByText('模拟助手正在思考 · SC03', { exact: true }).waitFor()
  await form.getByText('已保存 2 / 4 段', { exact: true }).waitFor()
  await form.getByText(/最近状态更新.*\d+:\d+/u).waitFor()
  await background()

  // Edit the same library and switch the active scene using ordinary UI while the model is still thinking.
  await page.getByRole('button', { name: '全剧资产库', exact: true }).click()
  await openOverview(lib)
  await overviewCard(lib, '林岚01').locator('.drama-name').click()
  await lib.getByRole('button', { name: '管理资产', exact: true }).click()
  await inspectorName.fill('林岚（后台定稿）')
  await lib.getByRole('button', { name: '保存修改', exact: true }).click()
  await lib.getByRole('button', { name: '保存修改', exact: true }).waitFor({ state: 'hidden' })
  await lib.getByRole('button', { name: '关闭资产详情' }).click()
  await lib.getByRole('button', { name: '关闭全剧资产库', exact: true }).click()
  await lib.waitFor({ state: 'hidden' })
  await createNextCanvasScene(page, 1, '1-2')
  const beforeFinish = await currentRevision()
  const switchProject = async (id, name, scene) => {
    await page.getByRole('complementary', { name: '项目资源管理器' }).getByRole('button', { name: '项目库', exact: true }).click()
    const library = page.locator('.oxlyc-library-page')
    await library.locator('[data-project-card]').filter({ hasText: name }).locator('.library-project-cover').click()
    await library.locator('[role="button"][tabindex="0"]').getByText(scene, { exact: true }).click()
    await page.waitForURL(url => url.href.includes('projectId=' + id))
    await page.locator('.workbench-shell__body[aria-busy="false"]').waitFor()
    await page.locator('.generation-canvas-v2__stage').hover()
  }
  await switchProject('drama-ui-test', '资产库验收', '1-1')
  const otherDraft = () => page.evaluate(() => window.oxlycDesktop.dramaAssets.readDraft('drama-ui-test'))
  const beforeOther = await otherDraft()
  assert.equal(await page.getByRole('button', { name: '查看拆解进度', exact: true }).count(), 0)
  await app.evaluate(() => {
    const pending = [...globalThis.heldDramaReplies]
    if (pending.length !== 1 || pending[0][1].sc !== '03') throw new Error('Expected only the active SC03 request')
    const [id, request] = pending[0]
    globalThis.heldDramaReplies.delete(id)
    request.deliver()
  })
  const resultEntry = page.getByRole('button', { name: '查看拆解结果', exact: true })
  await page.waitForFunction(async () => (await window.oxlycDesktop.dramaAssets.readDraft('drama-original-test')).value?.draft.completed === 4)
  assert.equal(await resultEntry.count(), 0)
  assert.deepEqual(await otherDraft(), beforeOther)
  await switchProject('drama-original-test', '原版总表验收', '1-2')
  await resultEntry.waitFor()
  assert.equal(await lib.isVisible(), false)
  assert.equal(await currentRevision(), beforeFinish, 'Background completion keeps the import pending review')
  await resultEntry.click()
  await lib.getByText(/已对照剧本原文/).waitFor()
  const promptFile = await lib.getByRole('button', { name: '定位资产提示词.md', exact: true }).getAttribute('title')
  assert.ok(promptFile?.endsWith('/资产提示词.md'))
  const projectRoot = await page.evaluate(async () => (await window.oxlycDesktop.projects.read('drama-original-test')).lastKnownRootPath)
  const exportedPrompts = readFileSync(path.join(projectRoot, promptFile), 'utf8')
  assert.equal((exportedPrompts.match(/^`{3}text$/gm) || []).length, 9)
  await lib.getByRole('button', { name: '刷新入库预览', exact: true }).click()
  await lib.getByRole('button', { name: '铺入资产库', exact: true }).click()
  await lib.locator('.drama-shade').waitFor({ state: 'hidden' })
  const calls = sceneRequests()
  assert.equal(calls[0].threadId, calls[1].threadId, 'retry after reopening the library resumes the first segment')
  assert.equal(calls[2].threadId, calls[3].threadId, 'retry resumes the second segment')
  assert.notEqual(calls[0].threadId, calls[2].threadId, 'independent segments have separate chats')
  assert.notEqual(calls[3].threadId, calls[4].threadId, 'switching agents keeps progress but starts a separate chat')
  const requests = calls.map(({ pasted, attachments, relative, profile, threadId, ...request }) => {
    assert.ok(threadId, 'Each segment must identify its own conversation')
    assert.equal(pasted, false)
    assert.deepEqual(profile, writingProfile)
    assert.deepEqual(attachments, [])
    assert.equal(relative, 'references/道具.md')
    return request
  })
  assert.deepEqual(requests, ['01','01','02','02','02','03','04'].map((sc, i) => {
    const agent = i < 4 ? 'codex' : 'minimax'
    return { sc, projectId:'drama-original-test',canvasId:'canvas-1-1',agent,model:agent+'-fixture',
      skillIds:['builtin:drama-master-table-1.7.1', 'writing-bound:' + writingProfile.fingerprint] }
  }))
  const referenceBytes = await page.evaluate(async id => {
    const resource = await window.oxlycDesktop.dramaAssets.readWritingSkillFile('drama-original-test', id, 'references/色卡.png')
    if (resource.attachment?.contentType !== 'image/png') throw Error('Unexpected image resource')
    const response = await fetch(resource.attachment.url)
    if (!response.ok) throw Error('Reference image is unavailable: ' + response.status)
    return [...new Uint8Array(await response.arrayBuffer())]
  }, 'writing-bound:' + writingProfile.fingerprint)
  assert.deepEqual(Buffer.from(referenceBytes), writingReference)
  const finalSource = await page.evaluate(async () => (await window.oxlycDesktop.dramaAssets.read('drama-original-test')).document.skillSource)
  assert.equal(finalSource.promptSkillId, writingSkillId)
  assert.deepEqual(finalSource.raw.meta.prompt_profile, writingProfile)
  // The user can save a common project setting after a one-off selection, then rewrite a single card.
  await libraryAction('项目写词设置')
  const settings = lib.getByRole('region', { name: '项目写词设置', exact: true })
  await settings.getByRole('radio', { name: writingSkillName, exact: true, checked: true }).waitFor()
  assert.equal(await projectWritingDefault(), writingSkillId, 'The imported draft supplies the writing default until an explicit project preference is saved')
  await settings.getByRole('radio', {name:writingSkillName, exact:true}).check()
  await settings.getByRole('button', { name: '保存项目默认' }).click()
  await settings.waitFor({ state: 'hidden' })
  await page.evaluate(async () => {
    const project = await window.oxlycDesktop.projects.read('drama-original-test')
    const canvas = project.payload.generationCanvases.find(c => c.name === '1-2')
    if (!canvas) throw new Error('No active scene canvas for writing')
    localStorage.setItem('oxlyc:canvas-assistant:v1:' + JSON.stringify([project.id, canvas.id]), JSON.stringify({ mode: 'native', agent: 'codex' }))
  })
  await lib.getByRole('button', { name: '批量制作', exact: true }).click()
  const categories = lib.getByRole('group', { name: '资产分类' })
  const selectionBar = lib.getByRole('region', { name: '批量写提示词', exact: true })
  const writing = lib.getByRole('region', { name: '提示词审核', exact: true })
  const writeOne = async (category, choice) => {
    await categories.getByRole('button', { name: category }).click()
    await choice.check()
    await batchActions(lib).getByText('仅处理已选 1 项', { exact: true }).waitFor()
    await batchActions(lib).getByRole('button', { name: '批量写词', exact: true }).click()
    await selectionBar.locator('.studio-picker-row').getByText(writingSkillName, { exact: true }).waitFor()
    await selectionBar.getByRole('button', { name: '开始写词（1）', exact: true }).waitFor()
    assert.equal(await overview(lib).getByRole('checkbox').count(), 1)
    assert.ok(await choice.isChecked())
    await selectionBar.getByRole('button', { name: '开始写词（1）', exact: true }).click()
  }
  await writeOne(/^道具/, overview(lib).getByRole('checkbox', { name: '缺角红车票', exact: true }))
  await writing.getByText('红色票纸，缺角有细小绒边。', { exact: true }).waitFor()
  const adoption = writing.getByRole('checkbox', { name: '采纳 缺角红车票' })
  await adoption.uncheck()
  await writing.getByRole('button', { name: '关闭' }).click()
  const beforeAdoption = await page.evaluate(async () => (await window.oxlycDesktop.dramaAssets.read('drama-original-test')).document.library)
  assert.notEqual(beforeAdoption.assets.find(a => a.canonicalName === '缺角红车票').prompt, '红色票纸，缺角有细小绒边。')
  await lib.getByRole('button', { name: '查看候选提示词', exact: true }).click()
  await writing.getByText('1 项待审核').waitFor()
  assert.equal(await adoption.isChecked(), false)
  await adoption.check()
  await writing.getByRole('button', { name: '应用选中项（1）' }).click()
  await writing.waitFor({ state: 'hidden' })
  const rewritten = await page.evaluate(async () => (await window.oxlycDesktop.dramaAssets.read('drama-original-test')).document)
  const bound = await page.evaluate(async id => window.oxlycDesktop.dramaAssets.bindWritingSkill('drama-original-test', id), writingSkillId)
  const appliedWritingProfile = { mode: 'external', source: bound.name, fingerprint: bound.fingerprint, promptSkillId: writingSkillId }
  assert.equal(bound.name, writingSkillName)
  assert.deepEqual(rewritten.skillSource.raw.meta.asset_prompt_profiles['道具资产']['缺角红车票'], appliedWritingProfile)
  assert.equal(rewritten.library.assets.find(a => a.canonicalName === '缺角红车票').prompt, '红色票纸，缺角有细小绒边。')
  assert.ok(rewritten.library.assets.some(a => a.prompt.includes('定稿校核用词')))
  const portraitCard = rewritten.library.assets.find(a => a.canonicalName === '周叔（站务制服）')
  const portraitPrompt = '50mm 平视半身照。周叔身穿藏蓝站务制服站在月台边，身后是候车室的暖光。'
  await batchActions(lib).getByRole('button', { name: '清空选择', exact: true }).click()
  await writeOne(/^角色/, overview(lib).locator(`[id="drama-card-${portraitCard.id}"]`).getByRole('checkbox'))
  await writing.getByText(portraitPrompt, { exact: true }).waitFor()
  await writing.getByRole('button', { name: '应用选中项（1）' }).click()
  await writing.waitFor({ state: 'hidden' })
  const savedPortrait = await page.evaluate(async id => (await window.oxlycDesktop.dramaAssets.read('drama-original-test')).document.library.assets.find(a => a.id === id), portraitCard.id)
  assert.equal(savedPortrait.prompt, portraitPrompt)
  assert.deepEqual(savedPortrait.writingProfile, appliedWritingProfile)
  await categories.getByRole('button', { name: /^全部/ }).click()
  await batchActions(lib).getByRole('button', { name: '退出批量', exact: true }).click()
  await openOriginal()
  await lib.getByRole('button', { name: '导出离线 HTML' }).click()
  await lib.getByRole('button', { name: '导出离线 HTML' }).waitFor({ state: 'visible' })
  await page.waitForFunction(() => ![...document.querySelectorAll('button')].find(b => b.textContent === '导出离线 HTML')?.disabled)
  assert.match(readFileSync(path.join(temp, 'report.html'), 'utf8'), /红色票纸，缺角有细小绒边。/)
  assert.ok(readFileSync(path.join(temp, 'report.html'), 'utf8').includes(portraitPrompt))
  await lib.getByRole('button', { name: '返回资产库', exact: true }).click()
  await overviewCard(lib, '林岚（后台定稿）').waitFor()
  assert.deepEqual(await allCards.evaluateAll(cards => cards.map(card => card.id).sort()), nodeIds)
  await lib.getByRole('button', { name: '关闭全剧资产库', exact: true }).click()
  await lib.waitFor({ state: 'detached' })
  assert.equal(await currentSceneName(page).textContent(), '1-2')
  assert.equal(await resultEntry.count(), 0)
  console.log('Verified deletion of empty and populated report nodes, persisted removal, original HTML access and restored placement.')
  console.log('Verified original strict import, 4 scenes/9 assets, offline iframe navigation, asset focus, dependent generation plan and stable reimport.')
  console.log('Verified saved draft recovery, per-segment progress, project and scene switching, background completion in the original project and explicit import.')
  await verifyConversationHandoff(app, page, withRelationship, readExample('txt').toString('utf8'))
  await verifyAssetGallery(page, temp)
  assert.deepEqual(pageErrors, [])
  console.log(
    'Passed: import, three categories, scene filter, full-screen report, reimport, batch plan, export, reopen and unchanged scene.',
  )
}
try {
  await runChecks()
} catch (e) {
  console.error('Evidence:', temp)
  if (page) {
    await page.screenshot({ path: path.join(temp, 'failure.png') }).catch(() => {})
    console.error(
      (
        await page
          .locator('body')
          .innerText()
          .catch(() => '')
      ).slice(-2800),
    )
  }
  throw e
} finally {
  progressProvider?.close()
  await app.close()
}
