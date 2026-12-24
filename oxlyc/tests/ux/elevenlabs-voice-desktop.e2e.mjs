// Production Electron, preload, IPC and local sample protocol. Remote provider is mocked; no user data or paid calls.
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
const require = createRequire(import.meta.url), root = process.cwd()
const buildRoot = process.env.OXLYC_VOICE_TEST_BUILD ? path.resolve(root, process.env.OXLYC_VOICE_TEST_BUILD) : root
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-voice-desktop-'))
const output = path.join(root, '.artifacts/elevenlabs-voice-desktop')
fs.mkdirSync(output, { recursive: true })
const entry = path.join(temp, 'main.cjs'), userData = path.join(temp, 'user-data')
fs.writeFileSync(entry, [
  "const {app,BrowserWindow,ipcMain}=require('electron');",
  'app.setAppPath(' + JSON.stringify(root) + ');',
  "app.commandLine.appendSwitch('disable-background-timer-throttling');app.commandLine.appendSwitch('disable-renderer-backgrounding');",
  "BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_event,win)=>win.hide());",
  "global.voiceAudit={requests:[],runs:[],rejectClone:true,voices:Array.from({length:10},(_,i)=>({voice_id:'test-'+i,name:'隔离音色 '+(i+1),category:'cloned',preview_url:'https://voice-preview.example/'+i+'.wav'}))};",
  "const originalFetch=global.fetch;global.fetch=async(url,init={})=>{if(!String(url).startsWith('https://api.elevenlabs.io/'))return originalFetch(url,init);const q=String(url);voiceAudit.requests.push({url:q,method:init.method||'GET'});",
  "if(q.endsWith('/v1/user/subscription'))return Response.json({voice_slots_used:voiceAudit.voices.length,voice_limit:10,can_use_instant_voice_cloning:true});",
  "if(q.includes('/v2/voices?'))return Response.json({voices:voiceAudit.voices,has_more:false});",
  "if(q.endsWith('/v1/models'))return Response.json([{model_id:'eleven_v4',name:'Eleven v4',can_do_text_to_speech:true}]);",
  "if(q.endsWith('/openapi.json'))return Response.json({});",
  "if(q.endsWith('/v1/voices/add')){voiceAudit.lastClone={name:init.body.get('name'),sizes:init.body.getAll('files').map(f=>f.size)};return voiceAudit.rejectClone?Response.json({detail:{code:'invalid_audio',message:'Test sample rejected'}},{status:400}):Response.json({voice_id:'test-new-clone',requires_verification:!!voiceAudit.verify});}",
  "const id=q.split('/').pop();if(init.method==='DELETE'){voiceAudit.voices=voiceAudit.voices.filter(v=>v.voice_id!==id);return Response.json({status:'ok'});}return Response.json(voiceAudit.voices.find(v=>v.voice_id===id));};",
  'const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{',
  "if(channel==='oxlyc:tasks:run'){voiceAudit.runs.push(args[1]);return{id:'speech-test',kind:'text_to_audio',status:'succeeded',assets:[{type:'audio',url:'oxlyc-local://asset/voice-desktop-test/assets/voice.wav'}],raw:{}};}",
  "if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};",
  "if(channel==='oxlyc:bots:desktop'&&args[1]?.kind!=='work-state'){const q=args[1];if(q.kind==='prepare')return{profile:'oxlyc',storage:{'group-chats':{}}};if(q.method==='profiles.list')return{profiles:[],bot_mode_protocol:true};if(q.method==='profiles.sessions'||q.method==='session.list')return{sessions:[]};return{};}",
  'return listener(...args);});require(' + JSON.stringify(path.join(buildRoot, 'dist-electron/main.js')) + ');',
].join('\n'))
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: userData, OXLYC_SETTINGS_DIR: userData, OXLYC_PROJECTS_DIR: path.join(temp, 'projects'),
  HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'no-python.exe'), OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0' }
delete env.ELECTRON_RUN_AS_NODE; delete env.VITE_DEV_SERVER_URL; delete env.OXLYC_DESKTOP_DEV
const app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env })
let page
try {
  page = await app.firstWindow(); page.setDefaultTimeout(25000)
  await page.waitForLoadState('domcontentloaded')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 1100))
  const projectRoot = await page.evaluate(async () => {
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN'); localStorage.setItem('oxlyc-color-scheme', 'dark')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    await window.oxlycDesktop.music.setSettings({ ...await window.oxlycDesktop.music.getSettings(), musicModel: 'music_v2', elevenLabsApiKey: 'isolated-test-key' })
    const source = { id: 'sample', kind: 'audio', categoryId: 'shots', title: '隔离样本.wav', position: { x: 40, y: 100 }, status: 'success', meta: {}, result: { id: 'a', type: 'audio', url: 'oxlyc-local://asset/voice-desktop-test/assets/voice.wav', createdAt: 200 } }
    const target = { id: 'voice', kind: 'audio', categoryId: 'shots', title: '克隆反馈验收', position: { x: 620, y: 100 }, prompt: '测试台词', status: 'idle', meta: { modelVendor: 'elevenlabs', vendor: 'elevenlabs', modelKey: 'eleven_v4', voice_id: 'test-0', elevenLabs: { id: 'eleven_v4', name: 'Eleven v4', capability: 'speech' } } }
    const record = await window.oxlycDesktop.projects.create({ id: 'voice-desktop-test', name: '音色隔离验收', version: 2, payload: { generationCanvas: { nodes: [source, target], edges: [{ id: 'edge', source: 'sample', target: 'voice', mode: 'reference' }], groups: [], selectedNodeIds: ['voice'] } } })
    return record.lastKnownRootPath
  })
  const rate = 8000, seconds = 5, wav = Buffer.alloc(44 + rate * seconds * 2)
  wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28)
  wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40)
  fs.mkdirSync(path.join(projectRoot, 'assets'), { recursive: true }); fs.writeFileSync(path.join(projectRoot, 'assets/voice.wav'), wav)
  await page.route('https://voice-preview.example/**', route => route.fulfill({ status: 200, contentType: 'audio/wav', body: wav }))
  await page.evaluate(() => { location.hash = '/studio?projectId=voice-desktop-test' }); await page.reload()
  await page.locator('[data-node-id="voice"]').waitFor()
  await page.locator('.canvas-loading-overlay').waitFor({ state: 'hidden', timeout: 45000 })
  await page.locator('[data-node-id="voice"]').click({ position: { x: 12, y: 12 } })
  const form = page.locator('.voice-clone-form')
  await form.getByLabel('音色名称', { exact: true }).fill('隔离新音色')
  assert.equal(await form.getByLabel('移除背景噪声', { exact: true }).isChecked(), true)
  assert.equal(await form.getByRole('button', { name: /上传并创建音色/ }).count(), 0)
  await page.screenshot({ path: path.join(output, 'compact-clone-panel.png') })
  await page.locator('[data-inline-generate]').click()
  await form.getByRole('alert').filter({ hasText: '音色名额已满（10 / 10）' }).waitFor()
  assert.equal(await app.evaluate(() => global.voiceAudit.requests.filter(r => r.method === 'POST').length), 0)
  await page.getByRole('button', { name: '管理音色 · 试听 / 删除', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'ElevenLabs 音色管理', exact: true })
  await dialog.getByText('音色名额：10 / 10', { exact: true }).waitFor()
  await dialog.getByRole('button', { name: '试听 隔离音色 1', exact: true }).click()
  await page.waitForFunction(() => { const a = document.querySelector('.eleven-voices audio'); return a && !a.paused && a.currentTime > 0 })
  await dialog.locator('.audio-tide').waitFor()
  await dialog.getByRole('combobox', { name: '播放速度' }).selectOption('1.25')
  await dialog.getByRole('slider', { name: '音量', exact: true }).press('ArrowLeft')
  assert.deepEqual(await dialog.locator('audio').evaluate(a => [a.playbackRate, a.volume]), [1.25, 0.99])
  await dialog.getByRole('button', { name: '删除音色 隔离音色 1', exact: true }).click()
  const confirmation = dialog.getByRole('alertdialog', { name: '确认删除音色 隔离音色 1' })
  await confirmation.waitFor()
  assert.equal(await app.evaluate(() => global.voiceAudit.requests.filter(r => r.method === 'DELETE').length), 0)
  await page.screenshot({ path: path.join(output, 'voice-delete-confirmation.png') })
  await confirmation.getByRole('button', { name: '确认删除音色', exact: true }).click()
  await dialog.getByText('音色名额：9 / 10', { exact: true }).waitFor()
  assert.equal(await app.evaluate(() => global.voiceAudit.requests.filter(r => r.method === 'DELETE').length), 1)
  assert.equal(fs.existsSync(path.join(projectRoot, 'assets/voice.wav')), true)
  await page.screenshot({ path: path.join(output, 'voice-manager-desktop.png') })
  await dialog.locator('[data-voice-id="test-1"]').getByRole('button', { name: '使用此音色' }).click()
  await page.getByRole('button', { name: '克隆声音', exact: true }).click()
  await form.getByLabel('音色名称', { exact: true }).fill('隔离新音色')
  await page.locator('[data-inline-generate]').click()
  await form.getByRole('alert').filter({ hasText: 'invalid_audio' }).waitFor()
  assert.equal((await form.innerText()).includes('Error invoking remote method'), false)
  assert.equal(await app.evaluate(() => global.voiceAudit.requests.filter(r => r.method === 'POST').length), 1)
  assert.equal(await app.evaluate(() => global.voiceAudit.runs.length), 0)
  await app.evaluate(() => { global.voiceAudit.rejectClone = false })
  await page.locator('[data-inline-generate]').click()
  await page.waitForFunction(() => document.querySelector('[data-node-id="voice"]')?.dataset.status === 'success')
  assert.equal(await app.evaluate(() => global.voiceAudit.runs.length), 1)
  assert.equal(await app.evaluate(() => global.voiceAudit.runs[0].request.extras.voice_id), 'test-new-clone')
  const source = page.locator('[data-node-id="sample"]'), player = source.locator('.audio-waveform-player')
  await source.locator('[data-waveform-status=ready]').waitFor()
  const track = player.getByRole('slider'), wave = await track.boundingBox()
  const grip = player.locator('.audio-waveform-grip'), hoverTime = player.locator('.audio-waveform-hover-time')
  const original = await source.boundingBox(), centerY = wave.y + wave.height / 2
  const waitForTime = seconds => page.waitForFunction(target =>
    Math.abs(document.querySelector('[data-node-id="sample"] audio').currentTime - target) < .1, seconds)
  await page.mouse.move(wave.x + wave.width * .5, centerY)
  await hoverTime.waitFor()
  assert.equal(await hoverTime.textContent(), '0:02.500')
  assert.equal(await track.evaluate(el => getComputedStyle(el).cursor), 'ew-resize')
  await page.mouse.click(wave.x + wave.width * .5, centerY)
  await waitForTime(2.5)
  // A click now starts canvas playback. Pause before testing a drag from the paused state.
  assert.equal(await player.locator('audio').evaluate(a => a.paused), false)
  await player.locator('.audio-waveform-toggle').click()
  assert.equal(await player.locator('audio').evaluate(a => a.paused), true)
  await page.mouse.move(wave.x + wave.width * .2, centerY)
  await page.mouse.down()
  await page.mouse.move(wave.x + wave.width * .8, centerY, { steps: 16 })
  await page.mouse.up()
  await waitForTime(4)
  assert.deepEqual(await source.boundingBox(), original, 'clicking and scrubbing the waveform only change playback time')
  assert.equal(await player.locator('audio').evaluate(a => a.paused), true)
  await grip.hover()
  await hoverTime.waitFor({ state: 'hidden' })
  assert.equal(await grip.evaluate(el => getComputedStyle(el).cursor), 'grab')
  for (const control of [grip, player.locator('.audio-waveform-toggle'), player.locator('.audio-waveform-mute'), player.locator('.audio-waveform-time > span:first-child'), player]) {
    const before = await source.boundingBox(), controlBox = await control.boundingBox()
    const x = controlBox.x + controlBox.width / 2, y = controlBox.y + (control === player ? controlBox.height - 5 : controlBox.height / 2)
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 25, y + 15, { steps: 8 })
    await page.mouse.up()
    const after = await source.boundingBox()
    assert.ok(Math.abs(after.x - before.x - 25) < 2 && Math.abs(after.y - before.y - 15) < 2, 'dragging the grip, controls or bottom edge moves the audio node')
    assert.equal(await player.locator('audio').evaluate(a => a.paused), true)
    assert.equal(await player.locator('audio').evaluate(a => a.muted), false)
    assert.ok(Math.abs(await player.locator('audio').evaluate(a => a.currentTime) - 4) < .1, 'moving the node never seeks')
  }
  await page.screenshot({ path: path.join(output, 'audio-drag-desktop.png') })
  await page.locator('.canvas-category-strip').getByRole('button', { name: '声音', exact: true }).click()
  const library = page.locator('[data-canvas-orb-board=audio]')
  const card = library.locator('[data-orb-node][data-kind=audio]').first()
  await card.locator('[data-waveform-status=ready]').waitFor()
  const originalName = await card.getAttribute('aria-label')
  const originalUrl = await card.locator('audio').getAttribute('src')
  const submissions = () => app.evaluate(() => global.voiceAudit.requests.filter(row => row.method === 'POST').length)
  const beforeCloning = await submissions()
  await card.click({ button: 'right' })
  const menu = page.locator('.orb-asset-menu')
  await menu.getByRole('menuitem', { name: '用声音模型处理' }).waitFor()
  await menu.screenshot({ path: path.join(output, 'audio-actions.png') })
  await menu.getByRole('menuitem', { name: '克隆声音', exact: true }).click()
  const clone = page.getByRole('dialog', { name: /克隆声音/ })
  const cloneName = clone.getByLabel('音色名称', { exact: true })
  assert.equal(await cloneName.inputValue(), originalName.replace(/\.wav$/i, ''))
  await cloneName.fill('声音库样本')
  await clone.locator('[data-clone-duration]').filter({ hasText: /5\.0 秒/ }).waitFor()
  const create = clone.getByRole('button', { name: /上传并创建音色/ })
  assert.equal(await create.isDisabled(), true)
  assert.equal(await submissions(), beforeCloning)
  await clone.getByRole('checkbox', { name: /我有权克隆/ }).check()
  await clone.screenshot({ path: path.join(output, 'library-clone.png') })
  await app.evaluate(() => { global.voiceAudit.verify = true })
  await create.click()
  await clone.getByRole('link', { name: '前往 ElevenLabs 完成验证' }).waitFor()
  assert.equal(await submissions(), beforeCloning + 1)
  assert.deepEqual(await app.evaluate(() => global.voiceAudit.lastClone), { name: '声音库样本', sizes: [wav.length] })
  assert.equal(await app.evaluate(() => global.voiceAudit.runs.length), 1, 'creating a library voice alone must not trigger TTS')
  await clone.getByRole('button', { name: '完成', exact: true }).click()
  await card.getByRole('button', { name: /^声音操作/ }).click()
  await menu.getByRole('menuitem', { name: '用声音模型处理' }).click()
  await menu.screenshot({ path: path.join(output, 'model-actions.png') })
  await menu.getByRole('menuitem', { name: /音乐分轨/ }).first().click()
  await library.waitFor({ state: 'hidden' })
  await page.waitForFunction(async url => {
    const record = await window.oxlycDesktop.projects.read('voice-desktop-test')
    return record.payload.generationCanvas.nodes.some(n => n.kind === 'audio' && n.categoryId === 'audio' && n.status === 'idle'
      && n.meta.modelVendor === 'elevenlabs' && n.meta.archetype?.modeId === 'stems' && n.meta.referenceAudioUrls?.[0] === url)
  }, originalUrl)
  assert.equal(await app.evaluate(() => global.voiceAudit.runs.length), 1, 'choosing a model creates only a draft')
  // The library should offer the new ID immediately, even before the remote voice list catches up.
  await app.evaluate(() => { global.voiceAudit.verify = false })
  await page.evaluate(() => window.oxlycDesktop.modelCatalog.setModelsEnabledAsync([{vendorKey:'elevenlabs',modelKey:'eleven_v4',enabled:false}]))
  await page.locator('.canvas-category-strip').getByRole('button', {name:'声音',exact:true}).click()
  await library.waitFor({ state:'visible' })
  await card.click({ button:'right' })
  await menu.getByRole('menuitem', {name:'克隆声音',exact:true}).click()
  await cloneName.fill('隔离测试旁白')
  await clone.getByRole('checkbox',{name:/我有权克隆/}).check()
  await create.click()
  const startSpeech = clone.getByRole('button',{name:'启用所选模型并用此音色配音',exact:true})
  await startSpeech.waitFor()
  assert.equal(await submissions(),beforeCloning+2)
  await clone.screenshot({path:path.join(output,'clone-to-speech.png')})
  await startSpeech.click()
  await library.waitFor({state:'hidden'})
  const voicePicker = page.getByRole('combobox',{name:'配音音色'})
  await voicePicker.waitFor()
  assert.equal(await voicePicker.inputValue(),'test-new-clone')
  assert.match(await voicePicker.locator('option:checked').innerText(),/隔离测试旁白/)
  await page.waitForFunction(async () => {
    const record=await window.oxlycDesktop.projects.read('voice-desktop-test')
    return record.payload.generationCanvas.nodes.some(n=>n.kind==='audio' && n.categoryId==='audio' && n.status==='idle'
      && n.meta.modelKey==='eleven_v4' && n.meta.voice_id==='test-new-clone' && n.meta.elevenLabsVoiceMode==='existing' && !n.prompt && !n.meta.referenceAudioUrls?.length)
  })
  assert.equal(await submissions(),beforeCloning+2,'using the clone does not re-upload')
  assert.equal(await app.evaluate(()=>global.voiceAudit.runs.length),1,'creating a speech draft does not submit TTS')
  await page.screenshot({path:path.join(output,'voice-draft.png')})
  assert.deepEqual(fs.readFileSync(path.join(projectRoot, 'assets/voice.wav')), wav)
  console.log('PASS: production Electron/preload/IPC, one-click clone then TTS, quota and provider error stop TTS, voice management, waveform hover and seeking, node drag from grip/controls/edge. Remote provider and TTS mocked; isolated project.')
} catch (error) {
  if (page) { await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {}); console.error((await page.locator('body').innerText().catch(() => '')).slice(-6000)) }
  throw error
} finally { await app.close() }
