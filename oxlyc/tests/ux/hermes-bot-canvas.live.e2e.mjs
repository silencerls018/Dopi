import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { _electron } from 'playwright'
import { parse, stringify } from 'yaml'
import { botComposer, enterBotProject, liveBotLaunchOptions, waitForBotWebapp } from './helpers/hermesBotWebapp.mjs'

// Only the model response is deterministic. The official SPA, chat loop, MCP, Electron and project files run locally.
const projectId = 'bot-canvas-test', canvasId = 'canvas-1-1', nodeId = 'shot-at-dusk'
const prompt = '雨后的街角，镜头缓缓推近。'
const message = `请把当前画布节点 ${nodeId} 的提示词改为「${prompt}」。`
const output = path.resolve('.tmp', 'bot-canvas-' + Date.now())
const model = http.createServer(async (req, res) => {
  const json = data => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(data))
  if (!req.url?.includes('/chat/completions')) return json({ object: 'list', data: [{ id: 'fixture', object: 'model' }] })
  let body = ''
  for await (const chunk of req) body += chunk
  const request = JSON.parse(body)
  const tool = request.tools?.find(t => t.function.name.endsWith('oxlyc_set_node_prompt'))?.function.name
  const editing = tool && request.messages.some(m => typeof m.content === 'string' && m.content.includes(message))
    && !request.messages.some(m => m.role === 'tool')
  console.log('Local chat model', { hasCanvasTool: !!tool, editing: !!editing, receivedToolResult: request.messages.some(m => m.role === 'tool') })
  const call = { id: 'call_canvas', type: 'function', function: { name: tool, arguments: JSON.stringify({ nodeId, prompt }) } }
  const reply = editing ? { role: 'assistant', content: null, tool_calls: [call] } : { role: 'assistant', content: '已更新画布节点。' }
  const frame = { id: 'chatcmpl-local', model: 'fixture', created: Math.floor(Date.now() / 1000) }
  const reason = editing ? 'tool_calls' : 'stop'
  if (!request.stream) return json({ ...frame, object: 'chat.completion', choices: [{ index: 0, message: reply, finish_reason: reason }] })
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  for (const choice of [{ delta: editing ? { ...reply, tool_calls: [{ ...call, index: 0 }] } : reply, finish_reason: null }, { delta: {}, finish_reason: reason }]) {
    res.write('data: ' + JSON.stringify({ ...frame, object: 'chat.completion.chunk', choices: [{ ...choice, index: 0 }] }) + '\n\n')
  }
  res.end('data: [DONE]\n\n')
})

await new Promise(resolve => model.listen(0, '127.0.0.1', resolve))
let app
try {
  const options = liveBotLaunchOptions(output)
  const base = 'http://127.0.0.1:' + model.address().port + '/v1'
  const config = { model: { default: 'fixture', provider: 'custom', base_url: base, context_length: 64000 },
    providers: { fixture: { transport: 'chat_completions', base_url: base, default_model: 'fixture', api_key: 'fixture-only' } },
    onboarding: { run: false }, tools: { tool_search: { enabled: 'off' } }, sessions: { auto_prune: false } }
  const home = options.env.HERMES_HOME
  const profiles = path.join(home, 'profiles')
  for (const dir of [home, ...fs.readdirSync(profiles).map(name => path.join(profiles, name))]) {
    fs.writeFileSync(path.join(dir, 'config.yaml'), stringify(config))
    fs.writeFileSync(path.join(dir, '.env'), `OPENAI_API_KEY=fixture-only\nOPENAI_BASE_URL=${base}\n`)
  }
  app = await _electron.launch(options)
  // This fixture is a returning Webapp user with a preconfigured local provider.
  await app.context().addInitScript(() => {
    if (location.hostname === '127.0.0.1') localStorage.setItem('hermes-onboarding-skipped-v1', '1')
  })
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await page.evaluate(async ({ projectId, canvasId, nodeId }) => {
    for (const id of [projectId, 'another-project']) {
      const records = ['scene-before', canvasId].map((id, index) => ({ id, name: index ? '黄昏街角' : '内景', createdAt: 1, updatedAt: 1,
        snapshot: { nodes: [{ id: index ? nodeId : 'other-scene-node', kind: 'text', title: '街角镜头', prompt: '黄昏', position: { x: 80, y: 80 } }], edges: [], groups: [] } }))
      await window.oxlycDesktop.projects.create({ id, name: '街角分镜 ' + id, version: 2, payload: {
        generationCanvas: records[1].snapshot, activeGenerationCanvasId: canvasId, generationCanvases: records } })
    }
  }, { projectId, canvasId, nodeId })
  const bot = await enterBotProject(page, projectId)
  await page.locator(`[data-node-id="${nodeId}"]`).first().waitFor()
  await bot.click()
  const web = await waitForBotWebapp(app, page, projectId, { timeout: 360000 })
  console.log('Official BOT page ready', output)
  assert.equal(await web.title(), 'Hermes')
  assert.equal(await web.evaluate(() => typeof window.oxlycDesktop), 'undefined')
  const projectRoot = options.env.OXLYC_PROJECTS_DIR
  const projectHome = fs.readdirSync(projectRoot, { withFileTypes: true }).filter(d => d.isDirectory())
    .map(d => path.join(projectRoot, d.name, '.oxlyc', 'hermes-bots-native')).find(d => fs.existsSync(path.join(d, 'config.yaml')))
  const profile = new URL(web.url()).searchParams.get('profile') || 'default'
  const catalog = await web.evaluate(async profiles => {
    const key = Object.keys(sessionStorage).find(k => k.startsWith('hermes.webapp.session.'))
    const headers = { 'X-Hermes-Session-Token': sessionStorage.getItem(key) }
    return Promise.all(profiles.map(async profile => {
      const query = '?profile=' + encodeURIComponent(profile)
      const list = await (await fetch('/api/mcp/servers' + query, { headers })).json()
      const server = list.servers.find(entry => /^oxlyc_[a-f0-9]{16}$/.test(entry.name))
      if (!server) throw Error('Missing canvas MCP for ' + profile)
      const probe = await (await fetch('/api/mcp/servers/' + server.name + '/test' + query + '&refresh=true', { headers, method: 'POST' })).json()
      return { profile, server: server.name, tools: probe.tools?.map(t => typeof t === 'string' ? t : t.name) || [] }
    }))
  }, [...new Set([profile, 'default', 'film-director', 'gaffer'])])
  assert.equal(new Set(catalog.map(role => role.server)).size, catalog.length)
  for (const role of catalog) for (const name of ['oxlyc_read_canvas', 'oxlyc_canvas_control', 'oxlyc_manage_canvas_scenes', 'oxlyc_set_node_prompt']) {
    assert(role.tools.includes(name), role.profile + ' is missing ' + name)
  }
  const profileDir = profile === 'default' ? projectHome : path.join(projectHome, 'profiles', profile)
  const [registration] = Object.entries(parse(fs.readFileSync(path.join(profileDir, 'config.yaml'), 'utf8')).mcp_servers)
    .filter(([, server]) => server.url?.endsWith('/mcp/project-canvas'))
  assert(registration, 'Project canvas MCP is registered')
  const [, server] = registration
  const call = async (name, args = {}) => {
    const response = await fetch(server.url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: server.headers.Authorization },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })
    const frame = await response.json()
    if (frame.error || frame.result.isError) throw Error(frame.error?.message || frame.result.content[0].text)
    return JSON.parse(frame.result.content[0].text)
  }
  const projects = await call('oxlyc_list_projects')
  assert.deepEqual(projects.projects.map(p => p.id), [projectId])
  assert.equal(projects.activeProjectId, projectId)
  await assert.rejects(call('oxlyc_set_node_prompt', { projectId: 'another-project', nodeId, prompt }), /绑定的项目/)
  assert.equal((await call('oxlyc_manage_canvas_scenes', { action: 'list' })).activeCanvasId, canvasId)
  const view = await call('oxlyc_canvas_control', { action: 'get_view' })
  assert.equal(view.canvasId, canvasId)
  assert(view.view.width > 0 && view.view.height > 0)
  await call('oxlyc_canvas_control', { action: 'set_view', zoom: 0.9, offset: { x: 40, y: 50 } })
  assert.equal((await call('oxlyc_canvas_control', { action: 'get_view' })).view.zoom, 0.9)
  const welcome = web.getByRole('button', { name: /let.s get to work/i }).first()
  if (await welcome.isVisible()) await welcome.click()
  await web.keyboard.press('Escape')
  const editor = await botComposer(web)
  await editor.fill(message)
  await editor.press('Enter')
  await web.locator('[data-slot="aui_user-message-root"]:visible').filter({ hasText: message }).first().waitFor({ timeout: 45000 })
  const saved = id => page.evaluate(async id => (await window.oxlycDesktop.projects.readAsync(id)).payload, id)
  for (let i = 0; i < 120; i++) {
    if ((await saved(projectId)).generationCanvas.nodes.some(n => n.id === nodeId && n.prompt === prompt)) break
    await delay(1000)
  }
  const record = await saved(projectId)
  assert(record.generationCanvas.nodes.some(n => n.id === nodeId && n.prompt === prompt), 'Official Hermes chat updated the target node')
  assert.equal(record.generationCanvases.find(c => c.id === 'scene-before').snapshot.nodes[0].prompt, '黄昏')
  assert.equal((await saved('another-project')).generationCanvas.nodes[0].prompt, '黄昏')
  await web.getByText('已更新画布节点。', { exact: true }).first().waitFor({ timeout: 45000 })
  await web.screenshot({ path: path.join(output, 'official-bot.png') })
  const captured = await app.evaluate(async ({ BrowserWindow, desktopCapturer }) => {
    const owner = BrowserWindow.getAllWindows().find(window => window.contentView.children.length)
    owner.focus()
    const [width, height] = owner.getSize()
    const windows = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width, height } })
    return windows.find(source => source.id === owner.getMediaSourceId())?.thumbnail.toPNG().toString('base64')
  }).catch(() => undefined)
  if (captured) fs.writeFileSync(path.join(output, 'bot-window.png'), Buffer.from(captured, 'base64'))
  await bot.click()
  const node = page.locator(`[data-node-id="${nodeId}"]`).first()
  await node.waitFor({ state: 'visible' })
  await call('oxlyc_canvas_control', { action: 'fit_view' })
  await call('oxlyc_canvas_control', { action: 'select', nodeIds: [nodeId] })
  await node.scrollIntoViewIfNeeded()
  await page.waitForFunction(text => document.body.innerText.includes(text) || [...document.querySelectorAll('textarea')].some(e => e.value === text), prompt, { timeout: 10000 })
  await page.screenshot({ path: path.join(output, 'dopi-canvas.png') })
  console.log('PASS official BOT chat → project MCP → live DOPI canvas', output)
} finally {
  await app?.close()
  model.close()
}
