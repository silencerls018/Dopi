// Real isolated Electron + built native Hermes UI; deterministic gateway events.
import { preview } from 'vite'
import { _electron } from 'playwright'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const output = path.resolve('.tmp/provider-activity')
fs.mkdirSync(output, { recursive: true })
const harness = fs.readFileSync('tests/ux/hermes-bots-embed.e2e.mjs', 'utf8')
const start = harness.indexOf('  await page.addInitScript(() => {')
const end = harness.indexOf('\n  await page.goto(', start)
let setup = harness.slice(start, end)
setup = setup.replace('    window.__productionCalls = []', `    window.__productionCalls = []
    window.__activityEvent = (type, payload, physical = false, wrong = false) => {
      const snapshot = canonical.get('cinematographer')
      if (type === 'oxlyc.provider-activity' && !wrong) snapshot.oxlyc_provider_activity = payload.activity
      if (type === 'session.info' && payload.stored_session_id) {
        snapshot.stored_session_id = payload.stored_session_id
        snapshots.set(payload.stored_session_id, snapshot)
      }
      if (type === 'message.complete') {
        snapshot.running = false
        snapshot.messages.push({ role: 'assistant', text: payload.text })
      }
      window.postMessage({ channel: 'oxlyc-hermes-capabilities', kind: 'gateway-event',
        payload: { profile: 'cinematographer', event: { type,
          session_id: wrong ? 'foreign-session' : physical ? snapshot.stored_session_id : snapshot.session_id, payload } } }, '*')
    }`)
const promptStart = setup.indexOf("        if (payload.method === 'prompt.submit') {")
const promptEnd = setup.indexOf("        if (payload.method === 'model.options')", promptStart)
setup = setup.slice(0, promptStart) + `
        if (payload.method === 'prompt.submit') {
          const snapshot = snapshots.get(payload.params.session_id)
          snapshot.messages.push({ role: 'user', text: payload.params.text })
          snapshot.running = true
          window.__activityEvent('message.start', {})
          result = { status: 'started' }
        }
        if (payload.method === 'session.interrupt') {
          const snapshot = snapshots.get(payload.params.session_id)
          snapshot.running = false
          snapshot.oxlyc_provider_activity = null
          result = { interrupted: true }
        }
` + setup.slice(promptEnd)
const server = await preview({ configFile: false, build: { outDir: path.resolve('.generated/hermes-desktop') }, preview: { host: '127.0.0.1', port: 0 } })
let electron, page
try {
  const main = path.join(output, 'fixture-main.cjs')
  fs.writeFileSync(main, `const {app,BrowserWindow}=require('electron'); app.whenReady().then(()=>{ const w=new BrowserWindow({show:false,width:1280,height:900,webPreferences:{contextIsolation:true,nodeIntegration:false}}); w.loadURL('about:blank'); }); app.on('window-all-closed',()=>app.quit());`)
  electron = await _electron.launch({ executablePath: path.resolve('node_modules/electron/dist/electron.exe'), args: [main, `--user-data-dir=${path.join(output, 'user-data')}`] })
  page = await electron.firstWindow()
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await new Function('page', `return (async () => { ${setup} })()`)(page)
  await page.goto(`${server.resolvedUrls.local[0]}?embed=bots`)
  const chat = page.locator('[data-oxlyc-native-chat]')
  const composer = chat.locator('[contenteditable="true"]').first()
  const bar = chat.locator('[data-oxlyc-provider-activity]')
  const emit = (type, payload, physical = false, wrong = false) => page.evaluate(({ type, payload, physical, wrong }) => window.__activityEvent(type, payload, physical, wrong), { type, payload, physical, wrong })
  const activity = (phase, extra = {}) => ({ phase, requestId: 'fixture-request', startedAt: Date.now(), updatedAt: Date.now(), ...extra })
  await composer.fill('检查模型当前状态')
  await composer.press('Enter')
  await bar.getByText('等待模型响应', { exact: true }).waitFor()
  await emit('oxlyc.provider-activity', { activity: activity('queued', { queueCount: 9, queueElapsedMs: 12000 }) }, true, true)
  assert(!(await bar.innerText()).includes('模型排队'))
  await emit('oxlyc.provider-activity', { activity: activity('queued', { queueCount: 9, queueElapsedMs: 12000 }) }, true)
  await bar.getByText('模型排队中', { exact: true }).waitFor()
  assert((await bar.innerText()).includes('服务端排队数 9'))
  assert(!/第 9|预计/.test(await bar.innerText()))
  await page.screenshot({ path: path.join(output, 'queue.png') })
  await page.getByText('表演指导', { exact: true }).first().click()
  assert.equal(await bar.count(), 0)
  await page.getByText('摄影指导', { exact: true }).first().click()
  await bar.getByText('模型排队中', { exact: true }).waitFor()
  await emit('session.info', { stored_session_id: 'compressed-session', oxlyc_provider_activity: activity('queued') })
  await emit('oxlyc.provider-activity', { activity: activity('retrying', { attempt: 1, maxRetries: 3, retryDelayMs: 2000 }) }, true)
  await bar.getByText('正在重试', { exact: true }).waitFor()
  await emit('oxlyc.provider-activity', { activity: activity('waiting') }, true)
  await bar.getByText('等待模型响应', { exact: true }).waitFor()
  await emit('oxlyc.provider-activity', { activity: activity('reasoning') }, true)
  await emit('reasoning.delta', { text: '这是模型公开的分析摘要，用于核对场景信息。' })
  await bar.getByText('正在思考', { exact: true }).waitFor()
  // Upstream Hermes owns the collapsible component and its accessible trigger.
  const toggle = chat.locator('[data-slot="aui_thinking-disclosure"] button').first()
  await toggle.waitFor()
  if (await toggle.getAttribute('aria-expanded') === 'true') await toggle.click()
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click()
  await chat.getByText('这是模型公开的分析摘要，用于核对场景信息。', { exact: true }).waitFor()
  await page.screenshot({ path: path.join(output, 'reasoning.png') })
  await emit('oxlyc.provider-activity', { activity: null }, true)
  await emit('tool.start', { tool_call_id: 'tool1', name: 'read_file', arguments: { path: 'scene.txt' } })
  await bar.getByText('正在执行工具', { exact: true }).waitFor()
  await emit('tool.start', { tool_call_id: 'tool2', name: 'search', arguments: { query: 'scene' } })
  await emit('tool.complete', { tool_call_id: 'tool1', name: 'read_file', result: 'read' })
  await bar.getByText('正在执行工具', { exact: true }).waitFor()
  await emit('tool.complete', { tool_call_id: 'tool2', name: 'search', result: 'found' })
  await emit('message.delta', { text: '场景信息已核对。' })
  await bar.getByText('正在生成回答', { exact: true }).waitFor()
  await emit('message.complete', { text: '场景信息已核对。' })
  await bar.waitFor({ state: 'detached' })
  await composer.fill('再次检查，随后取消')
  await composer.press('Enter')
  await bar.waitFor()
  await emit('oxlyc.provider-activity', { activity: activity('queued', { updatedAt: Date.now() - 65000 }) }, true)
  await bar.getByText('上次状态：模型排队中', { exact: true }).waitFor()
  await chat.getByRole('button', { name: /停止|Stop/ }).last().click()
  await bar.waitFor({ state: 'detached' })
  assert.deepEqual(errors, [])
  fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify({ passed: true, realElectron: true, realModelCall: false,
    queue: true, retry: true, publicReasoning: true, nativeCollapsible: true, tool: true, staleStatus: true, completion: true, cancel: true, ownerIsolation: true, snapshotRestore: true, errors }, null, 2))
  console.log('PASS real Electron: queue/retry/reasoning/tool, snapshot restore, owner isolation, stale indication, completion/cancel.')
} catch (error) {
  await page?.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {})
  fs.writeFileSync(path.join(output, 'failure.txt'), await page?.locator('body').innerText().catch(() => '') || '')
  throw error
} finally {
  await electron?.close()
  await new Promise(resolve => server.httpServer.close(resolve))
}
