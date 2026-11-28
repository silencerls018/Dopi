import { preview } from 'vite'
import { _electron } from 'playwright'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

// Real isolated Electron + the built Hermes UI. Only the gateway is a fixture;
// no production project, account, running app or model call is touched.
const output = path.resolve('.tmp/bot-failed-turn-reopen')
fs.mkdirSync(output, { recursive: true })
const main = path.join(output, 'main.cjs')
fs.writeFileSync(main, `const {app,BrowserWindow}=require('electron'); app.whenReady().then(()=>{const w=new BrowserWindow({show:false,width:1280,height:900,webPreferences:{contextIsolation:true,nodeIntegration:false}}); w.loadURL('about:blank');}); app.on('window-all-closed',()=>app.quit());`)
const server = await preview({ configFile: false, build: { outDir: path.resolve('.generated/hermes-desktop') }, preview: { host: '127.0.0.1', port: 0 } })
let app, page
try {
  app = await _electron.launch({ executablePath: path.resolve('node_modules/electron/dist/electron.exe'), args: [main, `--user-data-dir=${path.join(output, 'userdata')}`] })
  page = await app.firstWindow()
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(() => {
    const profiles = ['cinematographer', 'film-director'].map((name, i) => ({
      name, title: ['摄影指导', '导演'][i], display_name: ['摄影指导', '导演'][i],
      ui_meta: { 'hermes-bots': { title: ['摄影指导', '导演'][i] } },
      canonical_session: { id: `stored-${name}`, resolved_id: `stored-${name}`, title: 'Bot Chat', root_title: 'Bot Chat', message_count: 2 },
    }))
    const failure = 'HTTP 422: Antigravity：检测到原生工具调用，已中止本轮'
    const snapshots = Object.fromEntries(profiles.map(bot => [bot.name, {
      session_id: `runtime-${bot.name}`, stored_session_id: `stored-${bot.name}`, running: false,
      messages: [{ role: 'user', text: '既有用户问题', row_id: 1 }, { role: 'assistant', text: '既有回复', row_id: 2 }],
      inflight: bot.name === 'cinematographer' ? { status: 'error', error: failure } : null,
      info: { model: 'fixture', provider: 'fixture', cwd: 'C:/isolated', lazy: false },
    }]))
    window.__calls = []
    window.__failNextResume = false
    window.addEventListener('message', event => {
      const m = event.data
      if (m?.channel !== 'oxlyc-hermes-capabilities' || m.kind !== 'bots') return
      const p = m.payload
      let result = {}, error
      if (p.kind === 'prepare') result = { profile: 'cinematographer', storage: { 'selected-roster-bot-v1': 'local::cinematographer' } }
      if (p.kind === 'catalog-models') result = { providers: [], models: [] }
      if (p.kind === 'rpc') {
        window.__calls.push(p)
        if (p.method === 'groups.capabilities') result = { driver: true, persistent_process: true }
        if (p.method === 'groups.list') result = { rooms: [], next_offset: null }
        if (p.method === 'profiles.list') result = { profiles, bot_mode_protocol: true }
        if (p.method === 'profiles.sessions') result = { sessions: [] }
        if (p.method === 'session.list') result = { sessions: [profiles.find(bot => bot.name === p.profile).canonical_session] }
        if (p.method === 'session.resume') {
          result = snapshots[p.profile]
          if (p.profile === 'cinematographer' && window.__failNextResume) {
            window.__failNextResume = false
            error = 'isolated transport unavailable'
          }
        }
        if (p.method === 'file.attach') result = { attached: true, path: 'C:/isolated/retained.txt', ref_text: '@file:"C:/isolated/retained.txt"' }
        if (p.method === 'model.options') result = { providers: [], models: [] }
        if (p.method === 'commands.catalog') result = { commands: [] }
        if (p.method === 'session.control.read') result = { control: { goal: null, loop: null, heartbeat: null, revision: '0', updated_at: 0 } }
      }
      window.postMessage({ channel: m.channel, kind: 'response', id: m.id, ok: !error, ...(error ? { error } : { result }) }, '*')
    })
  })
  await page.goto(`${server.resolvedUrls.local[0]}?embed=bots`)
  const chat = page.locator('[data-oxlyc-native-chat]')
  const composer = chat.locator('[contenteditable="true"]').first()
  const loading = page.locator('[data-oxlyc-chat-loading]')
  const select = async title => {
    await page.getByText(title, { exact: true }).first().click()
    await loading.waitFor({ state: 'hidden' })
    await chat.getByText(title, { exact: true }).waitFor()
  }
  await chat.getByText('既有回复', { exact: true }).waitFor()
  await loading.waitFor({ state: 'hidden' })
  await composer.fill('保留中的草稿')
  await chat.locator('input[type="file"]').setInputFiles({ name: 'retained.txt', mimeType: 'text/plain', buffer: Buffer.from('retain') })
  await chat.getByText('retained.txt', { exact: true }).waitFor()
  await select('导演')
  await select('摄影指导')
  assert.equal(await page.getByText('无法打开 摄影指导 的聊天', { exact: true }).count(), 0)
  await chat.getByRole('status').filter({ hasText: 'HTTP 422: Antigravity' }).waitFor()
  assert.equal(await composer.innerText(), '保留中的草稿')
  await chat.getByText('retained.txt', { exact: true }).waitFor()
  await chat.getByText('既有回复', { exact: true }).waitFor()
  await page.screenshot({ path: path.join(output, 'reopened.png') })
  await select('导演')
  await page.evaluate(() => { window.__failNextResume = true })
  await page.getByText('摄影指导', { exact: true }).first().click()
  await loading.getByText(/isolated transport unavailable/).waitFor()
  await loading.getByRole('button', { name: '重试', exact: true }).click()
  await loading.waitFor({ state: 'hidden' })
  assert.equal(await composer.innerText(), '保留中的草稿')
  await chat.getByText('retained.txt', { exact: true }).waitFor()
  const calls = await page.evaluate(() => window.__calls)
  assert(!calls.some(call => ['session.create', 'session.delete', 'prompt.submit'].includes(call.method)))
  assert.deepEqual(errors, [])
  await page.screenshot({ path: path.join(output, 'transport-retry.png') })
  console.log('PASS: failed model turn reopens; real resume failure remains visible and retryable; same history, draft and attachment preserved')
} catch (error) {
  if (page) {
    console.error(await page.locator('body').innerText().catch(() => 'unavailable'))
    await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {})
  }
  throw error
} finally {
  await app?.close()
  await new Promise(resolve => server.httpServer.close(resolve))
}
