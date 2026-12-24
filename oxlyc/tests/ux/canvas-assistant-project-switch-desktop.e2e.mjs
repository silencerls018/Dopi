// Isolated desktop project library, canvas, history and native IPC. Only model replies are simulated.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright'

const root = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-assistant-project-switch-'))
const entry = path.join(temp, 'main.cjs')
const require = createRequire(import.meta.url)
function installFixtures({ ipcMain }, native, { beginCanvasAssistantTurn }, { createCanvasMcpClient }) {
  const audit = global.projectSwitchAudit = { requests: [], cancelled: [], pending: new Map(), heldWrites: new Map() }
  const register = native.registerNativeCanvasIpc
  native.registerNativeCanvasIpc = () => register({
    models: async () => ({ installed: true, loggedIn: true, models: [{ id: 'qa', name: 'QA', isDefault: true }] }),
    runWorkBuddy: input => new Promise((resolve, reject) => {
      const { projectId, canvasId, threadId, signal } = input
      const key = 'workbuddy-' + audit.requests.length
      audit.requests.push({ projectId, canvasId, threadId, key, attachments: input.attachments?.map(file => file.url) })
      const scope = { projectId, canvasId, threadId, agent: 'workbuddy' }
      const endTools = beginCanvasAssistantTurn({ ...scope, message: input.message, attachments: input.attachments })
      const tools = createCanvasMcpClient(scope, signal)
      const abort = () => { endTools(); audit.cancelled.push(key); reject(Error('手动停止')) }
      signal.addEventListener('abort', abort, { once: true })
      audit.pending.set(key, { tools, finish: text => {
        signal.removeEventListener('abort', abort)
        endTools()
        resolve({ text })
      } })
      input.onEvent({ type: 'runtime-status', label: 'WorkBuddy 正在处理测试请求' })
    }),
  })
  const handle = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = (channel, listener) => handle(channel, async (event, ...args) => {
    const input = args[0]
    if (channel === 'oxlyc:role-profiles:canvas-text-api') return {
      choices: [{ vendorKey: 'fixture', modelKey: 'qa', label: '测试模型', available: true }],
      effective: { vendorKey: 'fixture', modelKey: 'qa' }, reasoning: { options: ['default'], selected: 'default', state: 'available' },
    }
    if (channel === 'oxlyc:agents:chatV2:start') {
      const key = 'hermes-' + audit.requests.length
      audit.requests.push({ projectId: input.projectId, canvasId: input.canvasId, threadId: input.sessionKey, key })
      const emit = update => event.sender.send('oxlyc:agents:chatV2:event', { sessionId: key, event: update })
      audit.pending.set(key, {
        finish: text => { emit({ type: 'result', result: { text } }); emit({ type: 'done', reason: 'finished' }) },
        cancel: () => emit({ type: 'done', reason: 'cancelled' }),
      })
      return { sessionId: key }
    }
    if (channel === 'oxlyc:agents:chatV2:cancel') {
      audit.cancelled.push(input.sessionId)
      audit.pending.get(input.sessionId)?.cancel()
      return { ok: true }
    }
    if (channel === 'oxlyc:conversations:write') await audit.heldWrites.get(input.projectId)?.promise
    if (channel === 'oxlyc:tasks:run') throw Error('Fixture must not submit a generation job')
    return listener(event, ...args)
  })
}

fs.writeFileSync(entry, [
  "const electron = require('electron')",
  'electron.app.setAppPath(' + JSON.stringify(root) + ')',
  'electron.BrowserWindow.prototype.show = function () {}',
  "electron.app.commandLine.appendSwitch('disable-background-timer-throttling')",
  ';(' + installFixtures.toString() + ')(electron, ' + ['ai/nativeCanvas/ipc', 'capabilityCore/canvasAssistantScope', 'ai/nativeCanvas/mcpClient']
    .map(file => 'require(' + JSON.stringify(path.join(root, 'dist-electron', file + '.js')) + ')').join(', ') + ')',
  'require(' + JSON.stringify(path.join(root, 'dist-electron/main.js')) + ')',
].join('\n'))
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0',
  OXLYC_ELECTRON_USER_DATA_DIR: path.join(temp, 'user'), OXLYC_SETTINGS_DIR: path.join(temp, 'settings'),
  OXLYC_PROJECTS_DIR: path.join(temp, 'projects'), OXLYC_CAPABILITY_DIR: path.join(temp, 'capability'),
  HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'no-python.exe') }
for (const key of ['ELECTRON_RUN_AS_NODE', 'VITE_DEV_SERVER_URL', 'OXLYC_DESKTOP_DEV', 'OXLYC_DISABLE_CAPABILITY_CORE']) delete env[key]
const app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env })
try {
  const page = await app.firstWindow()
  page.setDefaultTimeout(12000)
  await page.waitForURL('**/index.html**', { waitUntil: 'domcontentloaded' })
  const modes = ['workbuddy', 'hermes']
  const name = id => '跨项目验收 ' + id
  const button = text => page.getByRole('button', { name: text, exact: true })
  const input = page.getByRole('textbox', { name: '画布助手输入' })
  const messages = page.locator('.canvas-assistant__messages')
  const message = text => messages.getByText(text, { exact: true })
  await page.evaluate(async modes => {
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    const canvasId = 'canvas-1-1'
    for (const mode of modes) for (const suffix of ['A', 'B']) {
      const id = mode + '-' + suffix
      const snapshot = { nodes: [{ id: 'same-node', kind: 'text', title: id, prompt: id, position: { x: 0, y: 0 } }], edges: [], groups: [] }
      await window.oxlycDesktop.projects.create({ id, name: '跨项目验收 ' + id, version: 2, payload: {
        generationCanvas: snapshot, activeGenerationCanvasId: canvasId, generationCanvases: [
          { id: canvasId, name: '1-1', updatedAt: 1, createdAt: 1, snapshot },
        ],
      } })
      if (mode === 'workbuddy') localStorage.setItem('oxlyc:canvas-assistant:v1:' + JSON.stringify([id, canvasId]),
        JSON.stringify({ mode: 'native', agent: 'workbuddy', modelsByAgent: { workbuddy: 'qa' } }))
    }
  }, modes)
  await page.getByText('新建空白项目', { exact: true }).first().waitFor()
  await page.reload({ waitUntil: 'domcontentloaded' })
  const open = async id => {
    const library = button('项目库')
    const embedded = await library.isVisible()
    if (embedded) await library.click()
    await page.locator('[data-project-card]').filter({ hasText: name(id) }).click()
    if (embedded) await page.locator('.oxlyc-library-page__main section [role=button]').filter({ has: page.getByText('1-1', { exact: true }) }).click()
    await page.waitForFunction(id => location.hash.includes('projectId=' + id), id)
    await page.locator('[data-node-id="same-node"]').first().waitFor()
    const launcher = page.locator('.generation-canvas-v2-assistant__launcher')
    if (await launcher.isVisible()) await launcher.click()
    await input.waitFor()
  }
  const begin = async (text, expectedProject) => {
    await input.fill(text)
    await button('发送').click()
    await button('停止回复').waitFor()
    for (let attempt = 0; attempt < 100; attempt++) {
      const request = await app.evaluate((_, projectId) => global.projectSwitchAudit.requests.findLast(r => r.projectId === projectId), expectedProject)
      if (request) { assert.equal(request.canvasId, 'canvas-1-1'); return request }
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    assert.fail('未收到 ' + expectedProject + ' 的请求')
  }

  for (const mode of modes) {
    const a = mode + '-A', b = mode + '-B'
    const requestA = '请将「后台只修改甲项目」写回 ' + a + ' 节点的提示词。'
    // The same user bubble contains both the file labels and the message body.
    const bubbleA = messages.locator('[data-role="user"]').filter({ hasText: requestA })
    const cancelled = () => app.evaluate(() => global.projectSwitchAudit.cancelled)
    const previousStops = await cancelled()
    await open(a)
    if (mode === 'workbuddy') {
      // A history Back to the library URL keeps the active canvas mounted.
      // Its draft and uploaded image must still belong to the same project.
      await page.locator('input[aria-label="添加聊天文件"]').setInputFiles(path.join(root, 'resources/onboarding-demo/shot-2.jpg'))
      const ready = page.locator('.canvas-assistant__composer [data-attachment-status="ready"]')
      await ready.waitFor()
      await input.fill(requestA)
      // Provide a real disk-backed File to the paste event without replacing the OS clipboard.
      const note = path.join(temp, '场次备注.txt')
      fs.writeFileSync(note, '只附在甲项目的备注')
      const source = await page.evaluateHandle(() => document.createElement('input'))
      await source.evaluate(el => { el.type = 'file' })
      await source.setInputFiles(note)
      await input.evaluate((el, source) => {
        const data = new DataTransfer()
        data.items.add(source.files[0])
        el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
      }, source)
      await source.dispose()
      await ready.filter({ hasText: '场次备注.txt' }).waitFor()
      await page.evaluate(() => new Promise(resolve => {
        window.addEventListener('popstate', () => resolve(), { once: true })
        history.back()
      }))
      await page.waitForFunction(id => location.hash.includes('projectId=' + id), a)
      assert.equal(await input.inputValue(), requestA)
      assert.equal(await ready.count(), 2)
    }
    const first = await begin(requestA, a)
    if (mode === 'workbuddy') {
      assert.equal(first.attachments?.length, 2)
      assert.ok(first.attachments.every(url => url.startsWith('oxlyc-local://asset/' + a + '/')))
      assert.equal(await page.evaluate(async url => (await fetch(url)).text(), first.attachments[1]), '只附在甲项目的备注')
    }
    await open(b)
    assert.deepEqual(await cancelled(), previousStops, '切换项目不能取消后台请求')
    assert.equal(await bubbleA.count(), 0)
    assert.equal(await messages.getByText('场次备注.txt', { exact: true }).count(), 0)
    const second = await begin(b + ' 的工作', b)
    if (mode === 'workbuddy') assert.equal(second.attachments?.length || 0, 0)
    assert.notEqual(first.threadId, second.threadId)
    if (mode === 'workbuddy') {
      const edited = await app.evaluate(async (_, { key, projectId, requestA }) => {
        const tools = global.projectSwitchAudit.pending.get(key).tools
        const review = await tools.callTool('oxlyc_resolve_canvas_request', {
          projectId, userQuote: requestA, effects: ['edit'], target: projectId, nodeIds: ['same-node'],
        })
        if (review.isError) return review
        const original = await tools.callTool('oxlyc_read_canvas', { projectId, nodeId: 'same-node' })
        if (original.isError) return original
        const { version } = JSON.parse(original.content[0].text)
        return tools.callTool('oxlyc_set_node_prompt', { projectId, nodeId: 'same-node', version, prompt: '后台只修改甲项目' })
      }, { key: first.key, projectId: a, requestA })
      assert.ok(!edited.isError, JSON.stringify(edited.content))
      const prompts = await page.evaluate(async ids => Promise.all(ids.map(async id => {
        const project = await window.oxlycDesktop.projects.readAsync(id)
        return project.payload.generationCanvas.nodes.find(n => n.id === 'same-node').prompt
      })), [a, b])
      assert.deepEqual(prompts, ['后台只修改甲项目', b])
    }
    await open(a)
    await bubbleA.waitFor()
    assert.equal((await bubbleA.innerText()).split('\n').at(-1), requestA)
    if (mode === 'workbuddy') assert.equal(await bubbleA.getByText('场次备注.txt', { exact: true }).count(), 1)
    await button('停止回复').waitFor()
    assert.equal(await message(b + ' 的工作').count(), 0)
    await open(b)
    await button('停止回复').click()
    await page.locator('.canvas-chat__stopped').last().waitFor()
    assert.deepEqual(await cancelled(), [...previousStops, second.key])

    // Hold A's next disk write, so immediate reentry must retain the completion newer than that snapshot.
    const reply = a + ' 已在后台完成'
    await app.evaluate((_, { a, key, reply }) => {
      let release
      const promise = new Promise(resolve => { release = resolve })
      global.projectSwitchAudit.heldWrites.set(a, { release, promise })
      global.projectSwitchAudit.pending.get(key).finish(reply)
    }, { a, key: first.key, reply })
    assert.equal(await message(reply).count(), 0)
    await open(a)
    await message(reply).waitFor()
    assert.equal(await message(reply).count(), 1)
    assert.equal(await message(b + ' 的工作').count(), 0)
    assert.equal(await button('停止回复').count(), 0)
    await app.evaluate((_, id) => {
      global.projectSwitchAudit.heldWrites.get(id).release()
      global.projectSwitchAudit.heldWrites.delete(id)
    }, a)
    await page.waitForFunction(async ({ a, reply }) => {
      const saved = await window.oxlycDesktop.conversations.read(a)
      return JSON.stringify(saved.conversations).includes(reply)
    }, { a, reply })
    await open(b)
    await message(b + ' 的工作').waitFor()
    assert.equal(await message(reply).count(), 0)
    assert.deepEqual(await cancelled(), [...previousStops, second.key])
    console.log('PASS · ' + mode + ' 顶层项目并行、后台回复、重新载入、仅取消当前项目')
  }
} finally {
  await app.close()
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 })
}
