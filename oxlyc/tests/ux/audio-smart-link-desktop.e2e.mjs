// Exercise the production Electron UI, with isolated projects and real local WAV files.
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url), root = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-audio-smart-link-'))
const output = path.join(root, '.artifacts/audio-smart-link-desktop')
fs.mkdirSync(output, { recursive: true })
const entry = path.join(temp, 'main.cjs'), userData = path.join(temp, 'user-data')
fs.writeFileSync(entry, [
  "const {app,BrowserWindow,ipcMain}=require('electron');",
  'app.setAppPath(' + JSON.stringify(root) + ');',
  "app.commandLine.appendSwitch('force-device-scale-factor','1');app.commandLine.appendSwitch('disable-background-timer-throttling');app.commandLine.appendSwitch('disable-renderer-backgrounding');",
  "BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_event,win)=>win.hide());",
  'const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{',
  "if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};",
  "if(channel==='oxlyc:bots:desktop'&&args[1]?.kind!=='work-state'){const q=args[1];if(q.kind==='prepare')return{profile:'oxlyc',storage:{'group-chats':{}}};if(q.method==='profiles.list')return{profiles:[],bot_mode_protocol:true};if(q.method==='profiles.sessions'||q.method==='session.list')return{sessions:[]};return{};}",
  "if(channel==='oxlyc:tasks:run')throw Error('Generation disabled in smart-link audit');",
  'return listener(...args);});require(' + JSON.stringify(path.join(root, 'dist-electron/main.js')) + ');',
].join('\n'))
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: userData, OXLYC_SETTINGS_DIR: userData, OXLYC_PROJECTS_DIR: path.join(temp, 'projects'),
  HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'no-python.exe'), OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0' }
delete env.ELECTRON_RUN_AS_NODE; delete env.VITE_DEV_SERVER_URL; delete env.OXLYC_DESKTOP_DEV

const names = ['测试音频甲', '测试音频乙', '测试音频丙']
const rate = 16000, wav = Buffer.alloc(44 + rate * 2)
wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16)
wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28)
wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40)
for (let i = 0; i < rate; i++) wav.writeInt16LE(Math.round(Math.sin(i / rate * Math.PI * 440) * 8000), 44 + i * 2)
const originals = names.map(name => { const file = path.join(temp, `${name}.wav`); fs.writeFileSync(file, wav); return file })

const app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env })
const evidence = { projectRoot: temp, paidModelCalls: false, scenarios: [], errors: [] }
let page
try {
  page = await app.firstWindow(); page.setDefaultTimeout(25000)
  page.on('pageerror', error => evidence.errors.push(error.message))
  await page.waitForLoadState('domcontentloaded')
  await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.unmaximize(); win.setSize(1440, 1000) })
  await page.evaluate(async () => {
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN'); localStorage.setItem('oxlyc-color-scheme', 'dark')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    await window.oxlycDesktop.modelCatalog.upsertVendor({ key: 'audio-link-test', name: '连线测试', enabled: true, authType: 'none', baseUrlHint: 'http://127.0.0.1:1' })
    await window.oxlycDesktop.modelCatalog.upsertModel({ vendorKey: 'audio-link-test', modelKey: 'audit-seedance', kind: 'video', labelZh: 'Seedance 2.5 连线验收', enabled: true, meta: { archetypeId: 'libtv-seedance-25' } })
  })
  const nav = page.locator('.canvas-category-strip')
  const audioCards = page.locator('[data-canvas-orb-board=audio] [data-orb-node][data-kind=audio]')
  const projectRoots = new Map()
  const poll = async (read, predicate) => {
    const deadline = Date.now() + 25000
    let value
    while (Date.now() < deadline) {
      value = await read()
      if (predicate(value)) return value
      await page.waitForTimeout(150)
    }
    throw new Error(`Audit condition did not settle: ${JSON.stringify(value)}`)
  }
  const snapshot = async id => {
    const record = JSON.parse(fs.readFileSync(path.join(projectRoots.get(id), '.oxlyc/project.json'), 'utf8'))
    const graph = record.payload.generationCanvas
    return { nodes: graph.nodes.map(node => ({ id: node.id, title: node.title, kind: node.kind, categoryId: node.categoryId,
      resultType: node.result?.type, url: node.result?.url, proxy: node.meta?.projectReferenceProxy === true })),
      edges: graph.edges, prompt: graph.nodes.find(node => node.id === 'test-video')?.prompt,
      directAudioUrls: graph.nodes.find(node => node.id === 'test-video')?.meta?.referenceAudioUrls || [] }
  }
  const waitReferences = (id, count) => poll(() => snapshot(id), state => state.edges.length + state.directAudioUrls.length === count)
  const showSounds = async () => {
    await nav.getByRole('button', { name: '声音', exact: true }).click()
    await page.getByRole('tab', { name: /^全部声音/ }).click()
    await page.waitForFunction(() => document.querySelectorAll('[data-canvas-orb-board=audio] [data-orb-node][data-kind=audio]').length === 3)
  }
  const smartClick = async () => {
    const video = page.locator('[data-node-id="test-video"]')
    const preview = video.locator('.node-inline-composer__prompt-preview')
    if (await preview.count()) await preview.click()
    await video.locator('[data-smart-reference-trigger]').click()
    const choices = page.locator('[data-magic-reference-popover] section button')
    while (await choices.count()) await choices.first().click()
  }
  const shotUi = () => page.evaluate(() => ({
    visibleNodes: [...new Set([...document.querySelectorAll('.generation-canvas-v2__stage [data-node-id]')].map(el => el.getAttribute('data-node-id')))],
    referenceTiles: document.querySelectorAll('[data-node-id="test-video"] [data-asset-reference-tile]').length,
    promptText: document.querySelector('[data-node-id="test-video"] .ProseMirror')?.textContent,
  }))

  for (const scenario of ['audio-nodes', 'files-only']) {
    const id = `audio-link-${scenario}`
    const projectRoot = await page.evaluate(async ({ id, names, scenario }) => {
      const titles = scenario === 'files-only' ? names.map(name => `${name}.wav`) : names
      const node = { id: 'test-video', kind: 'video', categoryId: 'shots', title: '分镜视频测试', position: { x: 600, y: 220 },
        size: { width: 520, height: 290 }, status: 'idle', prompt: `参考以下音频：${titles.map(name => `@${name}`).join(' ')}。`,
        meta: { modelKey: 'audit-seedance', modelVendor: 'audio-link-test', vendor: 'audio-link-test',
          archetype: { id: 'libtv-seedance-25', modeId: 'multimodal' }, ratio: '16:9', aspect_ratio_user_set: true, duration: 5, resolution: '720p' } }
      const record = await window.oxlycDesktop.projects.create({ id, name: `声音自动连线-${scenario}`, version: 2,
        payload: { generationCanvas: { nodes: [node], edges: [], groups: [], selectedNodeIds: [] } } })
      return record.lastKnownRootPath
    }, { id, names, scenario })
    projectRoots.set(id, projectRoot)
    if (scenario === 'files-only') {
      fs.mkdirSync(path.join(projectRoot, 'assets'), { recursive: true })
      for (const name of names) fs.writeFileSync(path.join(projectRoot, 'assets', `${name}.wav`), wav)
    }
    await page.evaluate(id => { location.hash = `/studio?projectId=${id}` }, id); await page.reload()
    await page.locator('.generation-canvas-v2__stage').waitFor()
    await page.locator('.canvas-loading-overlay').waitFor({ state: 'hidden', timeout: 45000 })
    if (scenario === 'audio-nodes') {
      await nav.getByRole('button', { name: '声音', exact: true }).click()
      const box = await page.locator('.orb-board-viewport').boundingBox()
      await page.mouse.click(box.x + box.width * .7, box.y + box.height * .65, { button: 'right' })
      const chooser = page.waitForEvent('filechooser')
      await page.getByRole('menuitem', { name: '上传', exact: true }).click()
      await (await chooser).setFiles(originals)
      await poll(() => snapshot(id), state => state.nodes.filter(node => node.categoryId === 'audio' && node.resultType === 'audio').length === 3)
    }
    await showSounds()
    await page.screenshot({ path: path.join(output, `${scenario}-sounds-before.png`) })
    await nav.getByRole('button', { name: '分镜', exact: true }).click()
    await page.locator('[data-node-id="test-video"]').waitFor()
    const before = await snapshot(id)
    assert.equal(before.nodes.filter(node => node.categoryId === 'shots' && node.resultType === 'audio').length, 0)
    await page.screenshot({ path: path.join(output, `${scenario}-shots-before.png`) })
    await smartClick()
    const linked = await waitReferences(id, 3)
    const ui = await poll(shotUi, ui => ui.referenceTiles === 3)
    assert.equal(linked.nodes.filter(node => node.categoryId === 'shots' && node.resultType === 'audio').length, 0)
    assert.deepEqual(ui.visibleNodes, ['test-video'])
    assert.equal(linked.nodes.length, before.nodes.length, 'smart-link never adds an audio proxy')
    assert.equal(linked.edges.length, scenario === 'audio-nodes' ? 3 : 0)
    assert.equal(linked.directAudioUrls.length, scenario === 'files-only' ? 3 : 0)
    await page.screenshot({ path: path.join(output, `${scenario}-shots-linked.png`) })
    await smartClick()
    await page.waitForTimeout(900)
    const repeated = await snapshot(id)
    assert.deepEqual(repeated.edges, linked.edges, 'repeat click must not duplicate connections')
    assert.deepEqual(repeated.nodes, linked.nodes, 'repeat click must not duplicate nodes')
    assert.deepEqual(repeated.directAudioUrls, linked.directAudioUrls, 'repeat click must not duplicate audio slots')
    await showSounds()
    assert.equal(await audioCards.count(), 3)
    await page.screenshot({ path: path.join(output, `${scenario}-sounds-linked.png`) })
    const result = { scenario, before, linked, ui, audioLibraryCount: 3, repeatedClickStable: true }
    evidence.scenarios.push(result)
    fs.writeFileSync(path.join(output, 'evidence.json'), JSON.stringify(evidence, null, 2))
    console.log(JSON.stringify({ scenario, audioNodesInSounds: linked.nodes.filter(node => node.categoryId === 'audio').length,
      audioNodesInShots: linked.nodes.filter(node => node.categoryId === 'shots' && node.resultType === 'audio').length,
      edgeCount: linked.edges.length, directAudioCount: linked.directAudioUrls.length, ui }))
    await page.reload()
    await nav.getByRole('button', { name: '分镜', exact: true }).click()
    await page.locator('[data-node-id="test-video"] .node-inline-composer__prompt-preview').click()
    result.afterReloadUi = await poll(shotUi, ui => ui.referenceTiles === 3)
    assert.deepEqual(result.afterReloadUi.visibleNodes, ['test-video'])
    if (scenario === 'files-only') {
      await page.locator('[data-node-id="test-video"] [data-asset-reference-tile]').nth(1).getByRole('button', { name: /移除/ }).click()
      result.afterReferenceRemoval = await waitReferences(id, 2)
      for (const name of names) assert.deepEqual(fs.readFileSync(path.join(projectRoot, 'assets', `${name}.wav`)), wav)
      await showSounds()
      assert.equal(await audioCards.count(), 3, 'removing a reference preserves library audio')
      await nav.getByRole('button', { name: '分镜', exact: true }).click()
      await smartClick()
      result.afterRemoveAndRelink = await waitReferences(id, 3)
      result.librarySurvivesReferenceRemoval = true
      assert.equal(result.afterRemoveAndRelink.nodes.length, 1)
      assert.equal(result.afterRemoveAndRelink.nodes.filter(node => node.proxy).length, 0)
      await page.screenshot({ path: path.join(output, `${scenario}-shots-relinked.png`) })
    }
  }
  for (const file of originals) assert.deepEqual(fs.readFileSync(file), wav)
  assert.deepEqual(evidence.errors, [])
  fs.writeFileSync(path.join(output, 'evidence.json'), JSON.stringify(evidence, null, 2))
  console.log('PASS: node-backed and file-only audio connect without storyboard audio nodes; repeat, reload and remove/relink preserve references and files')
} catch (error) {
  fs.writeFileSync(path.join(output, 'evidence.json'), JSON.stringify(evidence, null, 2))
  if (page) {
    console.error((await page.locator('body').innerText()).slice(-3500))
    await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {})
  }
  throw error
} finally { await app.close() }
