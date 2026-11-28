import { preview } from 'vite'
import { chromium, _electron } from 'playwright'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const electronMode = process.env.OXLYC_TEST_ELECTRON === '1'
const output = path.resolve('.tmp/bot-mid-turn', electronMode ? 'electron' : 'browser')
fs.mkdirSync(output, { recursive: true })
const harness = fs.readFileSync('tests/ux/hermes-bots-embed.e2e.mjs', 'utf8')
const start = harness.indexOf('  await page.addInitScript(() => {')
const end = harness.indexOf('\n  await page.goto(', start)
assert(start >= 0 && end > start, 'BOT fixture entry is available')
let setup = harness.slice(start, end)
setup = setup.replace('if (failure) delete window.__botFailures[readKey]', 'if (failure) { window.__lastBotRpcFailure = failure; delete window.__botFailures[readKey] }')
setup = setup.replace('    window.__productionCalls = []', `    window.__productionCalls = []
    window.__redirectStatus = 'redirected'
    window.__emitMidTurn = (type, body) => {
      const snapshot = canonical.get('cinematographer')
      window.postMessage({ channel: 'oxlyc-hermes-capabilities', kind: 'gateway-event', payload: { profile: 'cinematographer', event: { type, session_id: snapshot.session_id, payload: body } } }, '*')
    }
    window.__finishMidTurn = () => {
      const snapshot = canonical.get('cinematographer')
      const text = '已按第二句话继续回复'
      if (window.__queuedCorrection) {
        snapshot.messages.push({ role: 'user', text: window.__queuedCorrection })
        window.__queuedCorrection = null
      }
      snapshot.messages.push({ role: 'assistant', text })
      snapshot.running = false
      window.__emitMidTurn('message.complete', { text })
    }
    window.__continueMidTurn = () => window.__emitMidTurn('message.delta', { text: '已按第二句话继续' })`)
const promptStart = setup.indexOf("        if (payload.method === 'prompt.submit') {")
const promptEnd = setup.indexOf("        if (payload.method === 'model.options')", promptStart)
assert(promptStart >= 0 && promptEnd > promptStart)
setup = setup.slice(0, promptStart) + `
        if (payload.method === 'prompt.submit') {
          const snapshot = snapshots.get(payload.params.session_id)
          snapshot.messages.push({ role: 'user', text: payload.params.text })
          snapshot.running = true
          window.__emitMidTurn('message.start', {})
          if (payload.params.text.startsWith('第一句')) {
            snapshot.messages.push({ role: 'assistant', text: '第一轮已显示的分析' })
            window.__emitMidTurn('message.delta', { text: '第一轮已显示的分析' })
          }
          result = { status: 'started' }
        }
        if (payload.method === 'session.redirect') {
          const snapshot = snapshots.get(payload.params.session_id)
          result = { status: window.__redirectStatus, text: payload.params.text }
          if (result.status === 'redirected') snapshot.messages.push({ role: 'user', text: payload.params.text })
          if (result.status === 'queued') window.__queuedCorrection = payload.params.text
        }
` + setup.slice(promptEnd)

const server = await preview({ configFile: false, build: { outDir: path.resolve('.generated/hermes-desktop') }, preview: { host: '127.0.0.1', port: 0 } })
let browser
let electron
let page
try {
  if (electronMode) {
    const main = path.join(output, 'fixture-main.cjs')
    fs.writeFileSync(main, `const { app, BrowserWindow } = require('electron'); app.whenReady().then(() => { const window = new BrowserWindow({ width: 1280, height: 900, webPreferences: { contextIsolation: true, nodeIntegration: false } }); window.loadURL('about:blank'); }); app.on('window-all-closed', () => app.quit());`)
    electron = await _electron.launch({ executablePath: path.resolve('node_modules/electron/dist/electron.exe'), args: [main, `--user-data-dir=${path.join(output, 'user-data')}`] })
    page = await electron.firstWindow()
  } else {
    browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge' })
    page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  }
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await new Function('page', `return (async () => { ${setup} })()`)(page)
  await page.goto(`${server.resolvedUrls.local[0]}?embed=bots`)
  const chat = page.locator('[data-oxlyc-native-chat]')
  const composer = chat.locator('[contenteditable="true"]').first()
  const transcript = chat.locator('[data-slot="aui_thread-viewport"]')
  await composer.waitFor()
  const send = async text => { await composer.fill(text); await composer.press('Enter') }
  const openQueue = async () => {
    const toggle = chat.getByRole('button', { name: '1 条排队', exact: true })
    await toggle.waitFor()
    if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click()
  }
  const refreshPage = () => page.evaluate(() => new Promise(resolve => {
    const id = crypto.randomUUID()
    const receive = event => {
      if (event.data?.kind !== 'bot-page-refreshed' || event.data.id !== id) return
      window.removeEventListener('message', receive); resolve(event.data)
    }
    window.addEventListener('message', receive)
    window.postMessage({ channel: 'oxlyc-hermes-capabilities', kind: 'refresh-bot-page', id }, '*')
  }))
  await send('第一句：请分析这个镜头')
  await chat.getByText('第一轮已显示的分析', { exact: true }).waitFor()
  await page.evaluate(() => { window.__botDelays['cinematographer:session.redirect'] = 1200 })
  const correction = '第二句：再加上人物的表情变化'
  await send(correction)
  await transcript.getByText(correction, { exact: true }).waitFor({ timeout: 800 })
  assert.equal(await transcript.getByText(correction, { exact: true }).count(), 1, 'A follow-up appears once before the backend receipt')
  await page.waitForFunction(() => window.__botRpcCalls.some(call => call.method === 'session.redirect'))
  await page.waitForTimeout(1400)
  await page.evaluate(() => window.__continueMidTurn())
  await transcript.getByText('已按第二句话继续', { exact: true }).waitFor()
  const ordered = await transcript.innerText()
  assert(ordered.indexOf(correction) > ordered.indexOf('第一轮已显示的分析'))
  assert(ordered.indexOf('已按第二句话继续') > ordered.indexOf(correction), 'Continued output stays below the follow-up')
  await page.screenshot({ path: path.join(output, 'second-message-visible.png') })
  await page.getByText('表演指导', { exact: true }).first().click()
  assert.equal(await transcript.getByText(correction, { exact: true }).count(), 0, 'Another BOT cannot display this correction')
  await page.getByText('摄影指导', { exact: true }).first().click()
  await transcript.getByText(correction, { exact: true }).waitFor()
  await page.evaluate(() => window.__finishMidTurn())
  await transcript.getByText('已按第二句话继续回复', { exact: true }).waitFor()
  await page.waitForTimeout(600)
  assert.equal(await transcript.getByText(correction, { exact: true }).count(), 1)
  await page.getByText('表演指导', { exact: true }).first().click()
  await page.getByText('摄影指导', { exact: true }).first().click()
  await transcript.getByText(correction, { exact: true }).waitFor()
  assert.equal(await transcript.getByText(correction, { exact: true }).count(), 1, 'Resume keeps one durable follow-up')

  await send('第一句：模拟机器人尚在初始化')
  await page.evaluate(() => { window.__redirectStatus = 'queued'; window.__botDelays = {} })
  const queued = '第二句：初始化期间也要保留'
  await send(queued)
  await transcript.getByText(queued, { exact: true }).waitFor()
  await page.evaluate(() => window.__finishMidTurn())
  await page.waitForTimeout(600)
  assert.equal(await transcript.getByText(queued, { exact: true }).count(), 1, 'A backend-queued correction is visible and reconciles once')

  await send('第一句：模拟本轮刚结束的竞态')
  await page.evaluate(() => { window.__redirectStatus = 'rejected' })
  const rejected = '第二句：未接收就留在待发送队列'
  await send(rejected)
  await page.waitForFunction(text => window.__botRpcCalls.some(call => call.method === 'session.redirect' && call.params.text === text), rejected)
  await transcript.getByText(rejected, { exact: true }).waitFor({ state: 'hidden' })
  await openQueue()
  await chat.getByText(rejected, { exact: true }).waitFor()
  assert.equal(await transcript.getByText(rejected, { exact: true }).count(), 0, 'Rejected corrections must not masquerade as accepted user turns')
  await page.evaluate(() => window.__finishMidTurn())
  await page.waitForFunction(text => window.__botRpcCalls.some(call => call.method === 'prompt.submit' && call.params.text === text), rejected)
  await transcript.getByText(rejected, { exact: true }).waitFor()
  assert.equal(await transcript.getByText(rejected, { exact: true }).count(), 1, 'Rejected text is sent once after the live turn ends')
  await page.evaluate(() => window.__finishMidTurn())
  await page.waitForTimeout(500)

  await send('第一句：模拟接收接口失败')
  await page.evaluate(() => { window.__botFailures['cinematographer:session.redirect'] = '隔离测试接收失败' })
  const failed = '第二句：接口失败也不能丢'
  await send(failed)
  await page.waitForFunction(() => window.__lastBotRpcFailure === '隔离测试接收失败')
  await transcript.getByText(failed, { exact: true }).waitFor({ state: 'hidden' })
  await openQueue()
  await chat.getByText(failed, { exact: true }).waitFor()
  assert.equal(await transcript.getByText(failed, { exact: true }).count(), 0)
  await page.evaluate(() => window.__finishMidTurn())
  await page.waitForFunction(text => window.__botRpcCalls.some(call => call.method === 'prompt.submit' && call.params.text === text), failed)
  await transcript.getByText(failed, { exact: true }).waitFor()
  await page.evaluate(() => window.__finishMidTurn())
  await page.waitForTimeout(600)

  await send('第一句：先回答这一句')
  const automatic = '第二句：等第一句答完后自动发送'
  await chat.locator('input[type=file]').setInputFiles({ name: 'queued-script.txt', mimeType: 'text/plain', buffer: Buffer.from('queued attachment') })
  await chat.getByText('queued-script.txt', { exact: true }).waitFor()
  await page.waitForTimeout(200)
  await composer.fill(automatic)
  await chat.getByRole('button', { name: '排队消息', exact: true }).click()
  await openQueue()
  await chat.getByText(automatic, { exact: true }).waitFor()
  await chat.getByText('1 个附件', { exact: true }).waitFor()
  const draft = '刷新后仍需保留的未发送草稿'
  await composer.fill(draft)
  await page.evaluate(() => { window.__botDelays['cinematographer:file.attach'] = 1500 })
  await chat.locator('input[type=file]').setInputFiles({ name: 'draft-script.txt', mimeType: 'text/plain', buffer: Buffer.from('draft attachment') })
  await composer.evaluate(element => { window.__composerBeforeRefresh = element })
  const refreshes = await Promise.all([refreshPage(), refreshPage()])
  assert(refreshes.every(result => result.ok), 'Concurrent refresh requests finish successfully')
  assert(await composer.evaluate(element => window.__composerBeforeRefresh === element), 'Refresh keeps the actual composer mounted')
  assert.equal(await composer.innerText(), draft)
  await chat.getByText('draft-script.txt', { exact: true }).waitFor()
  await chat.getByText('1 个附件', { exact: true }).waitFor()
  await chat.getByText(automatic, { exact: true }).waitFor()
  await page.waitForTimeout(1600)
  await page.evaluate(() => { window.__botFailures['cinematographer:session.resume'] = '刷新失败验收' })
  const failedRefresh = await refreshPage()
  assert.equal(failedRefresh.ok, false)
  assert.match(failedRefresh.error, /刷新失败验收/)
  assert.equal(await composer.innerText(), draft, 'Failed refresh also retains the draft')
  await chat.getByText('draft-script.txt', { exact: true }).waitFor()
  await chat.getByText(automatic, { exact: true }).waitFor()
  assert.equal((await refreshPage()).ok, true, 'A failed refresh can be retried in place')
  await page.screenshot({ path: path.join(output, 'refresh-preserved.png') })
  assert.equal(await transcript.getByText(automatic, { exact: true }).count(), 0)
  assert.equal(await page.evaluate(text => window.__botRpcCalls.filter(call => call.params?.text === text).length, automatic), 0, 'Queue waits for the current reply without contacting the model')
  await page.evaluate(() => window.__finishMidTurn())
  await page.waitForFunction(text => window.__botRpcCalls.some(call => call.method === 'prompt.submit' && call.params.text.includes(text)), automatic)
  await transcript.getByText(automatic, { exact: false }).waitFor()
  const queuedCalls = await page.evaluate(text => window.__botRpcCalls.filter(call => call.method === 'prompt.submit' && call.params.text.includes(text)), automatic)
  assert.equal(queuedCalls.length, 1, 'Refreshed queue drains exactly once')
  assert.match(queuedCalls[0].params.text, /@file:/, 'Queued attachment remains part of the actual submit')
  assert.equal(await composer.innerText(), draft, 'Automatic queue drain keeps the separate draft')
  await chat.getByText('draft-script.txt', { exact: true }).waitFor()
  await page.evaluate(() => window.__finishMidTurn())
  await page.waitForTimeout(600)

  await composer.fill('')
  await chat.getByRole('button', { name: /移除.*draft-script.txt|删除.*draft-script.txt|Remove.*draft-script.txt/ }).click()

  await send('第一句：随后选择立即补充')
  await page.evaluate(() => { window.__redirectStatus = 'redirected' })
  const immediate = '第二句：从队列立刻补充当前回合'
  await composer.fill(immediate)
  await composer.press('Control+Enter')
  await openQueue()
  await chat.getByText(immediate, { exact: true }).waitFor()
  await chat.getByRole('button', { name: '引导 — 立即修正当前回合', exact: true }).click()
  await transcript.getByText(immediate, { exact: true }).waitFor()
  await chat.getByRole('button', { name: '1 条排队', exact: true }).waitFor({ state: 'hidden' })
  assert.equal(await page.evaluate(() => window.__botRpcCalls.filter(call => call.method === 'session.interrupt').length), 0, 'An immediate correction does not issue session.interrupt')
  await page.evaluate(() => window.__finishMidTurn())
  const calls = await page.evaluate(() => window.__botRpcCalls.filter(call => ['session.redirect', 'session.steer'].includes(call.method)))
  assert(calls.every(call => call.profile === 'cinematographer' && call.method === 'session.redirect'), 'Visible follow-ups use the owning BOT and visible redirect protocol')
  assert.deepEqual(errors, [])
  fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify({ passed: true, electronMode, isolatedRpcFixtures: true, realModelCall: false, immediateFollowUp: true, chronologicalStreaming: true, ownerIsolation: true, resumeWithoutDuplicate: true, backendQueued: true, rejectedAndFailedTextPreserved: true, explicitQueueAutoDrain: true, queuedImmediateCorrection: true, refreshPreservesDraft: true, refreshPreservesUploadingAttachment: true, refreshPreservesQueuedAttachment: true, failedRefreshPreservesInput: true, repeatedRefreshAndExactlyOnceDrain: true, calls, errors }, null, 2))
  console.log(`PASS BOT mid-turn display, ordering, resume, ownership, refresh draft/upload/queue preservation and exactly-once queue drain (${electronMode ? 'Electron' : 'browser'}, isolated RPC fixtures).`)
} catch (error) {
  if (page) {
    await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {})
    fs.writeFileSync(path.join(output, 'failure.txt'), await page.locator('body').innerText().catch(() => ''))
  }
  throw error
} finally {
  await browser?.close()
  await electron?.close()
  await new Promise(resolve => server.httpServer.close(resolve))
}
