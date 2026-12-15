import { preview } from 'vite'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'

const output = path.resolve(process.env.OXLYC_HERMES_TEST_OUTPUT || '.tmp/bot-crew')
fs.mkdirSync(output, { recursive: true })
const server = await preview({ configFile: false, build: { outDir: path.resolve(process.env.OXLYC_HERMES_DESKTOP_DIST || '.generated/hermes-desktop') }, preview: { host: '127.0.0.1', port: 0 } })
let browser
try {
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge' })
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  page.setDefaultTimeout(20_000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') console.error('CONSOLE', message.text()) })
  await page.addInitScript(() => {
    const profiles = ['film-director', 'gaffer', 'cinematographer'].map((name, index) => ({ name, title: ['导演', '表演指导', '摄影指导'][index], display_name: ['导演', '表演指导', '摄影指导'][index], sessions: [], ui_meta: { 'hermes-bots': { title: ['导演', '表演指导', '摄影指导'][index], group: '测试剧组' } } }))
    const storage = { 'selected-roster-bot-v1': 'local::cinematographer', 'group-chats': {} }
    if (location.search.includes('longTitle=1')) {
      const bot = profiles[2]
      bot.title = bot.display_name = bot.ui_meta['hermes-bots'].title = '剧集摄影与灯光连续性复核机器人 · 第一摄制组的分场跟拍与美术协调助理'
    }
    // Match the current gateway room protocol. Real persistence/restart/disband
    // coverage lives in hermes-groups-desktop.e2e.mjs with model calls blocked.
    const room = { room_id: 'test-room', name: '测试剧组', members: profiles.map(({ name, title }) => ({ member_id: name, profile: name, handle: name, display_name: title })) }
    const roomEvents = [
      { seq: 1, event_id: 'paused-discussion', room_id: room.room_id, kind: 'message.user', actor: { kind: 'user', id: 'test-user' }, payload: { text: '讨论这场戏', thread_id: 'thread-1' } },
      { seq: 2, event_id: 'pause', room_id: room.room_id, kind: 'room.activity', payload: { status: 'bounded', discussion_event_id: 'paused-discussion', thread_id: 'thread-1' } },
    ]
    if (location.search.includes('fresh=1')) delete storage['selected-roster-bot-v1']
    const snapshots = new Map()
    const canonical = new Map()
    window.__emitBotRequest = (profile, method, params) => {
      const snapshot = canonical.get(profile)
      window.postMessage({ channel: 'oxlyc-hermes-capabilities', kind: 'gateway-event', payload: { profile,
        event: { type: 'server.request', session_id: snapshot.session_id, payload: { id: `${method}-test`, method, params: { ...params, session_id: snapshot.session_id } } } } }, '*')
    }
    window.__emitBotCancel = (profile, method) => {
      const snapshot = canonical.get(profile)
      window.postMessage({ channel: 'oxlyc-hermes-capabilities', kind: 'gateway-event', payload: { profile,
        event: { type: 'request.cancel', session_id: snapshot.session_id, payload: { id: `${method}-test`, method, reason: 'timeout' } } } }, '*')
    }
    window.__emitBotFailure = profile => {
      const snapshot = canonical.get(profile)
      const text = 'This turn did not complete. Some actions may already have run; verify their effects before resending.'
      snapshot.messages.push({ role: 'assistant', text })
      snapshot.running = false
      snapshot.inflight = { status: 'error', error: 'WorkBuddy 工具响应缺少 content 或 tool_calls' }
      window.__botFailureSnapshot = snapshot
      window.postMessage({ channel: 'oxlyc-hermes-capabilities', kind: 'gateway-event', payload: { profile,
        event: { type: 'message.complete', session_id: snapshot.session_id, payload: { text, status: 'error', error: snapshot.inflight.error } } } }, '*')
    }
    window.__setDuplicatedResume = profile => {
      const snapshot = canonical.get(profile)
      const old = [
        { role: 'user', row_id: 82, text: '旧的按钮测试请求' },
        { role: 'assistant', row_id: 87, text: '旧的操作中断提示' },
      ]
      snapshot.messages = [...old,
        { role: 'user', row_id: 88, text: '最新请求：建立两个人打斗的场景' },
        { role: 'assistant', row_id: 114, text: '最新回复：正在搭建环绕镜头' },
        ...old]
      snapshot.running = false
      snapshot.inflight = null
    }
    let serial = 0
    window.__botRpcCalls = []
    window.__productionCalls = []
    window.__botDelays = {}
    window.__botFailures = {}
    window.__prepareFailure = location.search.includes('prepareFail=1')
    window.addEventListener('message', event => {
      const message = event.data
      if (message?.channel !== 'oxlyc-hermes-capabilities' || message.kind !== 'bots') return
      const payload = message.payload
      if (payload.kind === 'prepare' && window.__prepareFailure) {
        window.__prepareFailure = false
        window.postMessage({ channel: message.channel, kind: 'response', id: message.id, ok: false, error: '隔离测试：首次连接失败' }, '*')
        return
      }
      let result = {}
      if (payload.kind === 'prepare') result = { profile: 'oxlyc', storage }
      if (payload.kind === 'catalog-models') result = { providers: [], models: [] }
      if (payload.kind === 'start-production') { window.__productionCalls.push(payload); result = { taskId: 'isolated-production', boardId: 'isolated-board' } }
      if (payload.kind === 'storage') { storage[payload.key] = payload.value; window.__savedBotStorage = storage }
      if (payload.kind === 'rpc') {
        window.__botRpcCalls.push(payload)
        if (payload.method === 'groups.capabilities') result = { driver: true, persistent_process: true, seatable_profiles: profiles.map(bot => bot.name) }
        // The roster lists rooms for the active gateway profile. Only the director owns this fixture.
        if (payload.method === 'groups.list') result = { rooms: payload.profile === 'film-director' ? [room] : [], next_offset: null }
        if (payload.method === 'groups.state') result = { room, driver_status: { max_continues: 2 } }
        if (payload.method === 'groups.log') result = { events: roomEvents, has_more: false }
        if (payload.method === 'groups.continue') {
          roomEvents.push({ seq: roomEvents.length + 1, event_id: 'continued', room_id: room.room_id, kind: 'room.continued', payload: { discussion_event_id: payload.params.discussion_event_id } })
          result = { continued: true }
        }
        if (payload.method === 'groups.send') {
          const { event_id, payload: body } = payload.params
          if (!roomEvents.some(event => event.event_id === event_id)) roomEvents.push({ seq: roomEvents.length + 1, event_id, room_id: room.room_id, kind: 'message.user', actor: { kind: 'user', id: 'test-user' }, created_at: Date.now() / 1000, payload: body })
          result = { accepted: true, event_id }
        }
        if (payload.method === 'profiles.list') result = { profiles: profiles.map(bot => {
          const snapshot = canonical.get(bot.name)
          const last = snapshot?.messages.slice().reverse().find(message => ['user', 'assistant'].includes(message.role) && message.text?.trim())
          return { ...bot, last_session: null, canonical_session: snapshot ? { id: snapshot.stored_session_id,
            resolved_id: snapshot.stored_session_id, title: 'Bot Chat', root_title: 'Bot Chat',
            preview: last?.text || '', last_active: Date.now() / 1000 } : null }
        }), bot_mode_protocol: true }
        if (payload.method === 'profiles.sessions') result = { sessions: [] }
        if (payload.method === 'session.list') result = { sessions: canonical.has(payload.profile) ? [{ id: canonical.get(payload.profile).stored_session_id, title: 'Bot Chat', profile: payload.profile }] : [] }
        if (payload.method === 'session.create') {
          result = { session_id: `runtime-${payload.profile}-${++serial}`, stored_session_id: `stored-${payload.profile}-${serial}`, messages: [], inflight: null, info: { cwd: 'C:/isolated-project', model: 'test-model', provider: 'test' } }
          snapshots.set(result.session_id, result); snapshots.set(result.stored_session_id, result)
          if (payload.params.title === 'Bot Chat') canonical.set(payload.profile, result)
        }
        if (payload.method === 'session.resume') result = snapshots.get(payload.params.session_id) || { __oxlycRpcError: { message: 'Session not found', code: 4007 } }
        if (payload.method === 'prompt.submit') {
          const snapshot = snapshots.get(payload.params.session_id)
          if (snapshot) {
            snapshot.messages = [...snapshot.messages, { role: 'user', text: payload.params.text }]
            if (payload.params.text.includes('设计摄影')) {
              snapshot.running = true
              const send = (type, body) => window.postMessage({ channel: message.channel, kind: 'gateway-event', payload: { profile: payload.profile, event: { type, session_id: snapshot.session_id, payload: body } } }, '*')
              setTimeout(() => { send('message.start', {}); send('message.delta', { text: '正在分析摄影' }) }, 200)
              setTimeout(() => {
                snapshot.messages.push({ role: 'assistant', text: '正在分析摄影：跟随表演事件调整机位。' }); snapshot.running = false
                send('message.complete', { text: '正在分析摄影：跟随表演事件调整机位。' })
              }, 1200)
            } else snapshot.messages.push({ role: 'assistant', text: '(pass)' })
          }
        }
        if (payload.method === 'model.options') result = { providers: [], models: [] }
        if (payload.method === 'config.get' && payload.params.key === 'busy') result = { value: 'interrupt' }
        if (payload.method === 'commands.catalog') result = { commands: [] }
        if (payload.method === 'session.control.read') result = { control: { goal: null, loop: null, heartbeat: null, revision: 'test-0', updated_at: 0 } }
        if (payload.method === 'file.attach') result = { attached: true, path: 'C:/isolated-project/script.txt', ref_text: '@file:"C:/isolated-project/script.txt"' }
        if (payload.method === 'profiles.configure') result = { ui_meta_revisions: {} }
      }
      const readKey = `${payload.profile}:${payload.method}`
      const failure = payload.kind === 'rpc' && window.__botFailures[readKey]
      if (failure) delete window.__botFailures[readKey]
      const response = { channel: message.channel, kind: 'response', id: message.id, ok: !failure, ...(failure ? { error: failure } : { result }) }
      const delay = payload.kind === 'rpc' ? window.__botDelays[readKey] || 0 : 0
      setTimeout(() => window.postMessage(response, '*'), delay)
    })
  })
  await page.goto(`${server.resolvedUrls.local[0]}?embed=bots`)
  const refreshPage = () => page.evaluate(() => new Promise(resolve => {
    const id = crypto.randomUUID()
    const receive = event => {
      if (event.data?.kind !== 'bot-page-refreshed' || event.data.id !== id) return
      window.removeEventListener('message', receive); resolve(event.data)
    }
    window.addEventListener('message', receive)
    window.postMessage({ channel: 'oxlyc-hermes-capabilities', kind: 'refresh-bot-page', id }, '*')
  }))
  try {
    const activeBotTitle = page.locator('[data-oxlyc-native-chat] [data-oxlyc-bot-title]')
    await page.getByText('导演', { exact: true }).first().waitFor({ timeout: 25000 })
    await page.locator('[data-oxlyc-native-chat]').waitFor()
    assert.equal(await activeBotTitle.innerText(), '摄影指导', 'restore the project selection and open chat without a click')
    await page.evaluate(() => { window.__botDelays['gaffer:session.resume'] = 1500 })
    await page.getByText('表演指导', { exact: true }).first().click()
    await page.locator('[data-oxlyc-chat-loading]').getByText(/表演指导/).waitFor({ timeout: 500 })
    assert.equal(await page.locator('[data-oxlyc-native-chat]').count(), 0, 'a cold switch hides the previous bot')
    await page.waitForFunction(() => window.__botRpcCalls.some(call => call.profile === 'gaffer' && call.method === 'session.resume'))
    await page.getByText('摄影指导', { exact: true }).first().click()
    await activeBotTitle.filter({ hasText: /^摄影指导$/ }).waitFor({ timeout: 500 })
    await page.waitForTimeout(1800)
    assert.equal(await activeBotTitle.innerText(), '摄影指导', 'late resume cannot steal the latest selection')
    await page.evaluate(() => { window.__botFailures['film-director:session.list'] = 'isolated registry unavailable' })
    await page.getByText('导演', { exact: true }).first().click()
    await page.locator('[data-oxlyc-chat-loading][role="alert"]').getByText(/isolated registry unavailable/).waitFor()
    await page.locator('[data-oxlyc-chat-loading]').getByRole('button', { name: '重试', exact: true }).click()
    await activeBotTitle.filter({ hasText: /^导演$/ }).waitFor()
    await page.getByRole('button', { name: '关闭通知', exact: true }).click()
    await page.evaluate(() => { window.__botDelays = {} })
    await page.screenshot({ path: path.join(output, 'official-bots.png') })
    console.log(await page.locator('body').innerText())
    await page.getByText('测试剧组', { exact: true }).first().click()
    await page.screenshot({ path: path.join(output, 'official-group.png') })
    console.log('Group body:', await page.locator('body').innerText())
    await page.getByTestId('room-continue').click()
    await page.getByTestId('room-continued').waitFor()
    assert.equal(await page.getByTestId('room-continue').count(), 0, 'Acknowledged continuation retires the old pause control')
    assert.deepEqual(await page.evaluate(() => window.__botRpcCalls.filter(call => call.method === 'groups.continue').map(call => call.params)),
      [{ profile: 'film-director', room_id: 'test-room', discussion_event_id: 'paused-discussion' }], 'Continue targets exactly one paused discussion on its owning profile')
    await page.locator('textarea').first().fill('@everyone 请分别检查戏剧节奏、表演和摄影。')
    assert.equal((await refreshPage()).ok, true)
    assert.equal(await page.locator('textarea').first().inputValue(), '@everyone 请分别检查戏剧节奏、表演和摄影。', 'Refresh keeps the group draft')
    await page.evaluate(() => { window.__botDelays['film-director:groups.send'] = 1500 })
    await page.locator('main').getByRole('button', { name: /^(发送|Send)$/, exact: true }).click()
    await page.waitForFunction(() => window.__botRpcCalls.some(call => call.method === 'groups.send'))
    assert.equal((await refreshPage()).ok, true)
    assert.equal(await page.evaluate(() => window.__botRpcCalls.filter(call => ['session.interrupt', 'groups.stop'].includes(call.method)).length), 0, 'Refreshing does not stop active group work')
    await page.getByRole('log').getByText('@everyone 请分别检查戏剧节奏、表演和摄影。', { exact: true }).waitFor()
    assert.equal(await page.evaluate(() => window.__botRpcCalls.filter(call => call.method === 'groups.send').length), 1, 'Refresh does not duplicate the gateway send')
    assert.equal(await page.evaluate(() => window.__botRpcCalls.filter(call => call.method === 'prompt.submit').length), 0, 'Gateway groups do not fan out through old app-owned individual prompts')
    await page.getByText('摄影指导', { exact: true }).first().click()
    const directChat = page.locator('[data-oxlyc-native-chat]')
    await directChat.waitFor()
    const composer = directChat.locator('[contenteditable="true"]').first()
    await composer.fill('请根据表演事件设计摄影。')
    await composer.press('Enter')
    const previewRow = page.locator('[data-roster-key="local::cinematographer"]')
    await previewRow.getByText('请根据表演事件设计摄影。', { exact: true }).waitFor({ timeout: 1000 })
    await directChat.getByText('正在分析摄影', { exact: true }).waitFor({ timeout: 10000 })
    await directChat.getByText('正在分析摄影：跟随表演事件调整机位。', { exact: true }).waitFor()
    await previewRow.getByText('正在分析摄影：跟随表演事件调整机位。', { exact: true }).waitFor({ timeout: 2000 })
    await page.getByText('表演指导', { exact: true }).first().click()
    await composer.waitFor()
    assert.equal(await directChat.getByText('正在分析摄影：跟随表演事件调整机位。', { exact: true }).count(), 0)
    await page.getByText('摄影指导', { exact: true }).first().click()
    await directChat.getByText('正在分析摄影：跟随表演事件调整机位。', { exact: true }).waitFor()
    await page.screenshot({ path: path.join(output, 'official-native-chat.png') })
    await page.evaluate(() => window.__emitBotRequest('cinematographer', 'clarify', { questions: [{ qid: 'camera', question: '请选择摄影方案', choices: ['固定机位', '跟随人物'] }] }))
    await directChat.getByText('请选择摄影方案', { exact: true }).waitFor()
    await directChat.getByText('固定机位', { exact: true }).click()
    await directChat.getByRole('button', { name: /^确认并继续/ }).click()
    await page.waitForFunction(() => window.__botRpcCalls.some(call => call.method === 'clarify.lock'
      && call.params.request_id === 'clarify-test' && call.params.question_id === 'camera' && call.params.answer === '固定机位'), undefined, { timeout: 10000 })
    await page.evaluate(() => window.__emitBotRequest('cinematographer', 'approval', { command: 'echo cancelled-test', description: '过期授权', allow_permanent: false }))
    await directChat.getByText('echo cancelled-test', { exact: true }).waitFor()
    await page.evaluate(() => window.__emitBotCancel('cinematographer', 'approval'))
    await directChat.getByText('echo cancelled-test', { exact: true }).waitFor({ state: 'hidden' })
    const notifications = page.getByRole('region', { name: '通知', exact: true })
    await notifications.getByRole('button', { name: /关闭|Dismiss|忽略/ }).first().click()
    await notifications.getByText(/Approval timed out/).waitFor({ state: 'hidden' })
    await page.evaluate(() => window.__emitBotRequest('cinematographer', 'approval', { command: 'echo isolated-test', description: '独立测试授权请求', allow_permanent: false }))
    await directChat.getByText('echo isolated-test', { exact: true }).waitFor()
    await directChat.getByRole('button', { name: /拒绝|Deny|Reject/ }).first().click()
    await page.waitForFunction(() => window.__botRpcCalls.some(call => call.method === 'request.answer' && call.params.id === 'approval-test'), undefined, { timeout: 10000 })
    await page.evaluate(() => window.__setDuplicatedResume('cinematographer'))
    await page.getByText('表演指导', { exact: true }).first().click()
    await page.getByText('摄影指导', { exact: true }).first().click()
    await directChat.getByText('最新回复：正在搭建环绕镜头', { exact: true }).waitFor()
    assert.equal(await directChat.getByText('旧的按钮测试请求', { exact: true }).count(), 1)
    assert.equal(await directChat.getByText('旧的操作中断提示', { exact: true }).count(), 1)
    const transcript = await directChat.locator('[data-slot="aui_thread-viewport"]').innerText()
    assert(transcript.lastIndexOf('最新回复：正在搭建环绕镜头') > transcript.lastIndexOf('旧的操作中断提示'), 'Warm resume keeps the latest reply after the old interrupted turn')
    await page.getByText('导演', { exact: true }).first().click()
    await directChat.locator('input[type="file"]').setInputFiles({ name: 'script.txt', mimeType: 'text/plain', buffer: Buffer.from('1-1 夜 内 值班室\n林夏：把门关上。') })
    await directChat.getByText('script.txt', { exact: true }).waitFor()
    const directorRequest = '请根据上传剧本制作完整分镜和视频提示词。'
    await composer.fill(directorRequest)
    await composer.press('Enter')
    await page.waitForFunction(text => window.__botRpcCalls.some(call => call.method === 'prompt.submit' && call.profile === 'film-director' && call.params.text.includes(text)), directorRequest)
    const calls = await page.evaluate(() => window.__botRpcCalls)
    const directorSubmission = calls.find(call => call.method === 'prompt.submit' && call.profile === 'film-director' && call.params.text.includes(directorRequest))
    assert(directorSubmission.params.text.includes('@file:"C:/isolated-project/script.txt"'), `Native director entry retains the attached script reference: ${JSON.stringify(directorSubmission.params.text)}`)
    assert.equal(await page.evaluate(() => window.__productionCalls.length), 0, 'Native entry does not invoke app-owned production dispatch')
    assert(calls.some(call => call.method === 'prompt.submit' && call.profile === 'cinematographer'))
    assert(!calls.some(call => call.method === 'session.title' && call.params.session_id.startsWith('runtime-cinematographer-') && call.profile !== 'cinematographer'))
    await page.setViewportSize({ width: 390, height: 844 })
    await page.getByRole('button', { name: '返回 BOT 列表' }).click()
    await page.getByText('测试剧组', { exact: true }).first().click()
    await page.screenshot({ path: path.join(output, 'official-group-mobile.png') })
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    await page.getByRole('button', { name: '返回 BOT 列表' }).click()
    await page.screenshot({ path: path.join(output, 'official-roster-mobile.png') })
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto(`${server.resolvedUrls.local[0]}?embed=bots&fresh=1`)
    await activeBotTitle.filter({ hasText: /^导演$/ }).waitFor()
    assert.deepEqual(errors, [])
    await page.evaluate(() => window.__emitBotFailure('film-director'))
    await directChat.getByText('这一轮未能完成。部分操作可能已执行，重新发送前请先核对实际结果。', { exact: true }).waitFor()
    await directChat.getByRole('status').filter({ hasText: 'WorkBuddy 工具响应缺少 content 或 tool_calls' }).waitFor()
    await page.waitForTimeout(600)
    assert.equal(await directChat.getByText('This turn did not complete. Some actions may already have run; verify their effects before resending.', { exact: true }).count(), 0)
    await directChat.getByRole('button', { name: '重新读取会话', exact: true }).click()
    await directChat.getByText('这一轮未能完成。部分操作可能已执行，重新发送前请先核对实际结果。', { exact: true }).waitFor()
    assert.equal(await page.evaluate(() => window.__botFailureSnapshot.messages.at(-1).text), 'This turn did not complete. Some actions may already have run; verify their effects before resending.')
    assert.deepEqual(errors, [])
    await page.goto(`${server.resolvedUrls.local[0]}?embed=bots&prepareFail=1`)
    await page.waitForFunction(() => window.__prepareFailure === false)
    assert.equal((await refreshPage()).ok, true, 'Refresh retries a failed initial prepare without reloading')
    await page.locator('[data-oxlyc-native-chat]').waitFor()
    console.log('PASS official Hermes roster, group, text history, streaming, role switching, clarify, approval and screenplay production entry')
    await page.setViewportSize({ width: 819, height: 460 })
    await page.goto(`${server.resolvedUrls.local[0]}?embed=bots&longTitle=1`)
    await activeBotTitle.filter({ hasText: /美术协调助理$/ }).waitFor()
    assert.match(await activeBotTitle.getAttribute('title'), /美术协调助理$/)
    const settings = page.locator('[data-oxlyc-native-chat]').getByRole('button', { name: '机器人设置' })
    assert.ok(await settings.evaluate(button => {
      const rect = button.getBoundingClientRect()
      return rect.right <= innerWidth && button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
    }), 'A long BOT title must leave the settings action visible and clickable')
  } catch (error) {
    if (await page.getByText('Details', { exact: true }).count()) await page.getByText('Details', { exact: true }).click()
    console.error('RPC TRACE', await page.evaluate(() => window.__botRpcCalls.map(call => ({ method: call.method, profile: call.profile, session: call.params.session_id }))))
    console.error('Page errors:', errors, 'Body:', await page.locator('body').innerText())
    await page.screenshot({ path: path.join(output, 'failure.png') })
    throw error
  }
} finally {
  await browser?.close()
  await new Promise(resolve => server.httpServer.close(resolve))
}
