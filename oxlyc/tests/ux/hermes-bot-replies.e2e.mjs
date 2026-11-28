// Current production renderer, native history shapes, and an isolated transport.
// Real local samples are optional; no user session or model is operated by this test.
import { preview } from 'vite'
import { chromium, _electron } from 'playwright'
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const require = createRequire(import.meta.url)
const { withBotAgentReplies } = require('../../dist-electron/bots/desktopBotReplies.js')
const electronMode = process.env.OXLYC_TEST_ELECTRON === '1'
const output = path.resolve('.artifacts/crew-replies', electronMode ? 'electron' : 'browser')
fs.mkdirSync(output, { recursive: true })
const real = process.env.OXLYC_CREW_REAL_FIXTURE === '1'
const notice = (id, body, command = 'python /tools/bot_mode_dm.py --run-delivery') => `[IMPORTANT: Background process ${id} completed normally (exit code 0).\nCommand: ${command}\nOutput:\n${body}]`
const messages = real ? JSON.parse(fs.readFileSync('.tmp/crew-confirmation-audit/real-messages.json', 'utf8')) : [
  { row_id: 33, role: 'user', display_kind: 'process_complete', text: notice('proc_art', '关于资产生成的确认：请说明仅交付提示词还是创建草稿节点。'), timestamp: 1 },
  { row_id: 37, role: 'user', display_kind: 'process_complete', text: notice('proc_actor', '这些信息将帮助我准确生成表演指导，请补充镜头与站位。'), timestamp: 2 },
]
const receipts = real ? JSON.parse(fs.readFileSync('.tmp/crew-confirmation-audit/real-receipts.json', 'utf8')) : ['art', 'actor'].map((name, index) => ({ role: 'tool', tool_name: 'message_agent', content: JSON.stringify({ status: 'queued', process_id: `proc_${name}`, delivery_id: `delivery-${name}`, to: index ? '@gaffer' : '@production-designer' }) }))
const ordinary = { row_id: 80, role: 'user', display_kind: 'process_complete', text: notice('proc_build', '普通日志中的确认文字不属于岗位回复', 'node build.mjs'), timestamp: 3 }
const unverified = { row_id: 81, role: 'user', display_kind: 'process_complete', text: notice('proc_archived', '@gaffer 回执缺失的历史消息也应可见。') }
const snapshot = await withBotAgentReplies({ stored_session_id: 'stored-director', messages: [...messages, ordinary, unverified] }, 'film-director', 'stored-director', async () => ({ session_id: 'stored-director', profile: 'film-director', messages: receipts }))
assert.equal(Object.keys(snapshot.oxlyc_agent_replies || {}).length, 3)
const harness = fs.readFileSync('tests/ux/hermes-bots-embed.e2e.mjs', 'utf8')
const start = harness.indexOf('  await page.addInitScript(() => {'), end = harness.indexOf('\n  await page.goto(', start)
assert(start >= 0 && end > start)
let setup = harness.slice(start, end)
setup = setup.replace('    const canonical = new Map()', `    const canonical = new Map()
    window.__refreshBot = profile => { const snapshot = canonical.get(profile); window.postMessage({ channel: 'oxlyc-hermes-capabilities', kind: 'gateway-event', payload: { profile, event: { type: 'message.complete', session_id: snapshot.session_id, payload: { text: '' } } } }, '*') }`)
setup = setup.replace("['film-director', 'gaffer', 'cinematographer']", "['film-director', 'gaffer', 'cinematographer', 'production-designer']")
setup = setup.replaceAll("['导演', '表演指导', '摄影指导']", "['导演', '表演指导', '摄影指导', '美术']")
setup = setup.replace("'selected-roster-bot-v1': 'local::cinematographer'", "'selected-roster-bot-v1': 'local::film-director'")
const marker = '          snapshots.set(result.session_id, result); snapshots.set(result.stored_session_id, result)'
assert(setup.includes(marker))
setup = setup.replace(marker, `          if (payload.profile === 'film-director') Object.assign(result, ${JSON.stringify(snapshot)}, { stored_session_id: result.stored_session_id })\n${marker}`)
setup = setup.replace("else snapshot.messages.push({ role: 'assistant', text: '(pass)' })", "else snapshot.messages.push({ role: 'assistant', text: '收到补充资料，继续表演设计。' })")
const server = await preview({ configFile: false, build: { outDir: path.resolve('.generated/hermes-desktop') }, preview: { host: '127.0.0.1', port: 0 } })
let browser
let electron
let page
const checks = []
try {
  if (electronMode) {
    const main = path.join(output, 'fixture-main.cjs')
    fs.writeFileSync(main, `const { app, BrowserWindow } = require('electron'); app.whenReady().then(() => { const window = new BrowserWindow({ show: false, width: 1440, height: 1000, webPreferences: { contextIsolation: true, nodeIntegration: false } }); window.loadURL('about:blank'); }); app.on('window-all-closed', () => app.quit());`)
    electron = await _electron.launch({ executablePath: path.resolve('node_modules/electron/dist/electron.exe'), args: [main, `--user-data-dir=${path.join(output, 'user-data')}`] })
    page = await electron.firstWindow()
  } else {
    browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge' })
    page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
  }
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await new Function('page', `return (async () => { ${setup} })()`)(page)
  await page.goto(`${server.resolvedUrls.local[0]}?embed=bots`)
  const chat = page.locator('[data-oxlyc-native-chat]')
  await chat.locator('[data-oxlyc-agent-reply="production-designer"]').waitFor({ timeout: 30000 })
  await chat.locator('[data-oxlyc-agent-reply="gaffer"]').waitFor()
  const visible = await chat.innerText()
  assert(visible.includes('关于资产生成的确认'))
  assert(visible.includes('这些信息将帮助我准确生成表演指导'))
  assert.equal(await chat.locator('[data-oxlyc-agent-reply]').count(), 3)
  assert.equal(await chat.locator('[data-slot="aui_background-result"]').count(), 1)
  assert(!visible.includes('普通日志中的确认文字'))
  checks.push('both role questions visible; ordinary process log remains collapsed')
  const unknown = chat.locator('[data-oxlyc-agent-reply="unverified"]')
  assert((await unknown.innerText()).includes('来源待核实'))
  assert((await unknown.innerText()).includes('回执缺失的历史消息也应可见'))
  assert.equal(await unknown.getByRole('button').count(), 0)
  checks.push('unresolved delivery stays readable and offers no guessed role navigation')
  const resumes = await page.evaluate(() => window.__botRpcCalls.filter(call => call.method === 'session.resume').length)
  await page.evaluate(() => window.__refreshBot('film-director'))
  await page.waitForFunction(count => window.__botRpcCalls.filter(call => call.method === 'session.resume').length > count, resumes)
  await page.waitForTimeout(500)
  assert.equal(await chat.locator('[data-oxlyc-agent-reply]').count(), 3)
  checks.push('an unchanged warm resume keeps reply metadata aligned even without a timestamp')
  await page.screenshot({ path: path.join(output, real ? 'real-replies-visible.png' : 'replies-visible.png') })

  await page.reload()
  await chat.locator('[data-oxlyc-agent-reply="gaffer"]').waitFor()
  assert((await chat.innerText()).includes('这些信息将帮助我准确生成表演指导'))
  assert.equal(await chat.locator('[data-oxlyc-agent-reply]').count(), 3)
  checks.push('reload preserves expanded role replies without duplicates')

  await chat.getByRole('button', { name: '打开表演指导对话', exact: true }).click()
  await chat.getByText('表演指导', { exact: true }).waitFor()
  assert.equal(await chat.locator('[data-oxlyc-agent-reply]').count(), 0)
  const composer = chat.locator('[contenteditable="true"]').first()
  await composer.fill('补充资料：按已提交镜头和站位继续。'); await composer.press('Enter')
  await chat.getByText('收到补充资料，继续表演设计。', { exact: true }).waitFor()
  const calls = await page.evaluate(() => window.__botRpcCalls)
  const submitted = calls.find(call => call.method === 'prompt.submit')
  assert.equal(submitted.profile, 'gaffer')
  assert(submitted.params.session_id.includes('gaffer'))
  checks.push('native chat routes the answer to the original role; isolated transport returns its response')

  await page.getByText('导演', { exact: true }).first().click()
  await chat.locator('[data-oxlyc-agent-reply="gaffer"]').waitFor()
  assert.equal(await chat.locator('[data-oxlyc-agent-reply]').count(), 3)
  checks.push('role switching preserves identity and keeps replies out of the wrong conversation')

  await page.evaluate(() => window.__emitBotRequest('film-director', 'clarify', { questions: [{ qid: 'delivery', question: '正式对照：请选择交付方式', choices: ['仅提示词', '创建草稿节点'] }] }))
  await chat.getByText('正式对照：请选择交付方式', { exact: true }).waitFor()
  await chat.getByText('仅提示词', { exact: true }).click()
  await chat.getByRole('button', { name: /^确认并继续/ }).click()
  await page.waitForFunction(() => window.__botRpcCalls.some(call => call.method === 'clarify.lock' && call.params.request_id === 'clarify-test'
    && call.params.question_id === 'delivery' && call.params.answer === '仅提示词'))
  await page.evaluate(() => window.__emitBotRequest('film-director', 'approval', { command: 'echo isolated-approval', description: '权限对照', allow_permanent: false }))
  await chat.getByText('echo isolated-approval', { exact: true }).waitFor()
  await chat.getByRole('button', { name: /拒绝|Deny|Reject/ }).first().click()
  await page.waitForFunction(() => window.__botRpcCalls.some(call => call.method === 'request.answer' && call.params.id === 'approval-test'))
  checks.push('formal clarification and approval rejection remain native and operable')
  assert.deepEqual(errors, [])
  const result = { checks, realHistorySample: real, electronRenderer: electronMode, transport: 'isolated fixture', pageErrors: errors, modelCalls: 0, realProjectWrites: 0 }
  fs.writeFileSync(path.join(output, real ? 'real-result.json' : 'result.json'), JSON.stringify(result, null, 2))
  console.log(JSON.stringify(result, null, 2))
} catch (error) {
  if (page) { await page.screenshot({ path: path.join(output, 'failure.png') }); console.error(await page.locator('body').innerText()) }
  throw error
} finally {
  await browser?.close()
  await electron?.close()
  await new Promise(resolve => server.httpServer.close(resolve))
}
