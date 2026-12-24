// Real creation UI -> native BOT -> unchanged crew skills -> persisted canvas.
// Run explicitly: OXLYC_LIVE_MODEL_TEST=1 node tests/ux/creation-bot-live.e2e.mjs
import { _electron } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { parse, stringify } from 'yaml'

assert.equal(process.env.OXLYC_LIVE_MODEL_TEST, '1', 'Explicit live-model opt-in required')
const require = createRequire(import.meta.url)
const root = process.cwd()
const output = path.resolve(process.env.OXLYC_CREATION_TEST_OUTPUT || `.tmp/creation-bot-live-${Date.now()}`)
const home = path.join(output, 'hermes')
const sourceHome = path.resolve('../.runtime/hermes-home')
const deployment = JSON.parse(fs.readFileSync('../.runtime/hermes-deployment.json', 'utf8'))
const source = path.resolve('../.runtime/hermes-agent-sources', deployment.sha)
const evidence = { output, stages: [], errors: [] }
const record = (stage, detail = {}) => { evidence.stages.push({ stage, at: new Date().toISOString(), ...detail }); fs.writeFileSync(path.join(output, 'evidence.json'), JSON.stringify(evidence, null, 2)); console.log(stage, JSON.stringify(detail)) }
fs.mkdirSync(output, { recursive: true })
for (const name of ['default', 'oxlyc', 'film-director', 'gaffer', 'cinematographer', 'production-designer', 'screenwriter', 'storyboard-artist']) {
  const relative = name === 'default' ? '' : `profiles/${name}`
  const from = path.join(sourceHome, relative), to = path.join(home, relative)
  fs.mkdirSync(to, { recursive: true })
  for (const item of ['config.yaml', '.env', 'profile.yaml', 'SOUL.md', 'skills', 'memories', '.oxlyc-native-skills-owned.json', '.oxlyc-bot-model-selection.json']) {
    if (fs.existsSync(path.join(from, item))) fs.cpSync(path.join(from, item), path.join(to, item), { recursive: true })
  }
  const configPath = path.join(to, 'config.yaml')
  if (fs.existsSync(configPath)) {
    const config = parse(fs.readFileSync(configPath, 'utf8'))
    // Validation must not let Hermes' optional post-turn learning rewrite skills.
    config.auxiliary = { ...config.auxiliary, background_review: { ...config.auxiliary?.background_review, enabled: false } }
    // External skill directories must remain inside this test copy.
    if (config.skills?.external_dirs) config.skills.external_dirs = config.skills.external_dirs.map(value => {
      const absolute = path.resolve(value)
      assert(absolute.startsWith(sourceHome + path.sep), `Unisolated skill directory: ${absolute}`)
      return path.join(home, path.relative(sourceHome, absolute))
    })
    fs.writeFileSync(configPath, stringify(config))
  }
}
const entry = path.join(output, 'main.cjs')
fs.writeFileSync(entry, `const {app,BrowserWindow}=require('electron');app.setAppPath(${JSON.stringify(root)});BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_e,w)=>w.hide());require(${JSON.stringify(path.join(root, 'dist-electron/main.js'))});`)
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', HERMES_HOME: home, HERMES_PROFILE: 'oxlyc', OXLYC_HERMES_PROFILE: 'oxlyc',
  OXLYC_ELECTRON_USER_DATA_DIR: path.join(output, 'user-data'), OXLYC_SETTINGS_DIR: path.join(output, 'settings'), OXLYC_PROJECTS_DIR: path.join(output, 'projects'),
  HERMES_GATEWAY_LOCK_DIR: path.join(output, 'locks'), OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0',
  OXLYC_HERMES_PYTHON: path.resolve('../.runtime', deployment.venvDirectory, 'Scripts/python.exe'), OXLYC_HERMES_SOURCE_DIR: source }
delete env.ELECTRON_RUN_AS_NODE; delete env.VITE_DEV_SERVER_URL; delete env.OXLYC_DESKTOP_DEV
const app = await _electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env, timeout: 90000 })
const log = fs.createWriteStream(path.join(output, 'electron.log'))
app.process().stderr.on('data', chunk => log.write(chunk))
let page
try {
  page = await app.firstWindow()
  page.on('pageerror', error => { evidence.errors.push(error.message) })
  page.on('dialog', dialog => { void dialog.accept() })
  await page.waitForFunction(() => Boolean(window.oxlycDesktop?.projects), undefined, { timeout: 90000 })
  const script = '1-1 日 内 空教室\n人物：阿宁\n阿宁站在桌边，轻轻合上一本书，抬眼看向门口。\n阿宁（轻声）：等一下。\n◆拆分口'
  const projectId = `creation-native-${Date.now()}`
  const oldText = '此前讨论必须完整保留：窗边自然光。'
  const setup = await app.evaluate(({ app }, { output, projectId, script, oldText }) => {
    const require = process.mainModule.require.bind(process.mainModule), path = require('node:path'), fs = require('node:fs')
    const repository = require(path.join(app.getAppPath(), 'dist-electron/projects/repository.js'))
    const project = repository.createProject({ id: projectId, name: '创作区直连 BOT 验收', rootPath: path.join(output, 'project-a'), payload: {
      workbenchDocument: { version: 1, title: '空教室', contentJson: { type: 'doc', content: script.split('\n').map(text => ({ type: 'paragraph', content: [{ type: 'text', text }] })) }, updatedAt: Date.now() },
      generationCanvas: { nodes: [], edges: [], groups: [], selectedNodeIds: [] },
    } })
    const directory = repository.projectDirById(project.id)
    const history = { v: 3, roles: { director: { creation: { activeId: 'old-thread', threads: [{ id: 'old-thread', title: '旧讨论', createdAt: 1, updatedAt: 1, messages: [{ id: 'old-user', role: 'user', content: oldText, createdAt: 1 }] }] } } }, committedProposal: null }
    fs.writeFileSync(path.join(directory, '.oxlyc/conversations.json'), JSON.stringify(history))
    const other = repository.createProject({ id: projectId + '-other', name: '隔离对照项目', rootPath: path.join(output, 'project-b') })
    return { id: project.id, directory, otherId: other.id }
  }, { output, projectId, script, oldText })
  evidence.project = setup
  await page.evaluate(() => { for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1']) localStorage.setItem(key, 'seen'); localStorage.setItem('oxlyc:locale:v1', 'zh-CN') })
  await page.evaluate(id => { location.hash = `/studio?projectId=${id}` }, setup.id)
  await page.getByRole('button', { name: '创作', exact: true }).click({ timeout: 45000 })
  await page.getByRole('button', { name: '展开创作助手', exact: true }).click()
  await page.getByRole('button', { name: '剧组 BOT', exact: true }).click()
  const iframe = page.locator('iframe[title="创作区 BOT 对话"]')
  await iframe.waitFor({ timeout: 90000 })
  const frame = page.frameLocator('iframe[title="创作区 BOT 对话"]')
  const composer = frame.locator('[data-oxlyc-native-chat] [contenteditable="true"]').first()
  await composer.waitFor({ timeout: 150000 })
  await page.getByRole('button', { name: '此前创作区聊天记录', exact: true }).click()
  await page.locator('[data-creation-history]').getByText(oldText, { exact: true }).waitFor()
  await page.getByRole('button', { name: '返回 BOT 对话', exact: true }).click()
  await composer.fill('草稿保留检查')
  await page.getByRole('button', { name: '放大对话', exact: true }).click()
  await composer.getByText('草稿保留检查', { exact: true }).waitFor()
  await page.getByRole('button', { name: '缩小对话', exact: true }).click()
  await page.getByRole('button', { name: '收起 AI 创作区', exact: true }).click()
  await page.getByRole('button', { name: '展开创作助手', exact: true }).click()
  assert.equal(await composer.innerText(), '草稿保留检查')
  await page.screenshot({ path: path.join(output, 'creation-before.png'), animations: 'disabled' })
  record('creation-ready-history-and-draft-preserved')
  const prompt = '走流程，不用美术。只交付视频提示词草稿到当前画布，不生成图片、视频或音频。'
  await page.locator('.creation-context select').selectOption('full')
  await composer.fill(prompt)
  await composer.press('Enter')
  record('submitted-through-creation')
  const deadline = Date.now() + 18 * 60000
  let state, states = [], last = '', quietPasses = 0
  while (Date.now() < deadline) {
    const deliveries = path.join(setup.directory, '.oxlyc/crew-deliveries')
    states = fs.existsSync(deliveries) ? fs.readdirSync(deliveries).flatMap(name => {
      const f = path.join(deliveries, name, 'state.json'); return fs.existsSync(f) ? [JSON.parse(fs.readFileSync(f, 'utf8'))] : []
    }) : []
    state = states.find(value => ['delivered', 'waiting_assets'].includes(value.status) && Object.keys(value.nodeIds || {}).length)
    const status = JSON.stringify(states.map(value => ({ status: value.status, roles: Object.keys(value.sources), issues: value.issues, nodes: value.nodeIds })))
    if (status !== last) { record('delivery-progress', { states: JSON.parse(status) }); last = status }
    const work = state ? await page.evaluate(id => window.oxlycDesktop.kanban.agentStatus(id), setup.id) : null
    quietPasses = state && work?.ok && work.agents.every(agent => agent.status !== 'working') ? quietPasses + 1 : 0
    // A first delivery can be followed by the director's native review/revision turn.
    if (quietPasses >= 3) break
    await new Promise(resolve => setTimeout(resolve, 10000))
  }
  assert(state, 'No real crew canvas delivery within eighteen minutes; inspect preserved evidence')
  assert(quietPasses >= 3, 'Crew delivery must remain complete after all native follow-ups settle')
  assert(state.sources.director && state.sources.acting && state.sources.cinematography, 'All three roles actually delivered')
  const original = fs.readdirSync(path.join(setup.directory, '.oxlyc/crew-inputs')).map(name => fs.readFileSync(path.join(setup.directory, '.oxlyc/crew-inputs', name), 'utf8'))
  assert(original.includes(script), 'Exact page text was archived')
  const saved = JSON.parse(fs.readFileSync(path.join(setup.directory, '.oxlyc/project.json'), 'utf8'))
  const nodes = saved.payload.generationCanvas?.nodes || []
  assert(nodes.some(node => node.kind === 'video' && node.prompt?.includes('等一下')), 'Dialogue reached persisted video prompt node')
  const old = JSON.parse(fs.readFileSync(path.join(setup.directory, '.oxlyc/conversations.json'), 'utf8'))
  assert(old.roles.director.creation.threads.some(thread => thread.messages.some(message => message.content === oldText)))
  record('real-crew-delivered', { roles: Object.keys(state.sources), nodes: nodes.map(node => ({ id: node.id, kind: node.kind, promptLength: node.prompt?.length })) })
  await page.getByRole('button', { name: 'BOT 模式', exact: true }).click()
  const bots = page.frameLocator('iframe[title="Hermes 官方 Bots 与群聊"]')
  await bots.locator('[data-oxlyc-native-chat]').getByText(prompt, { exact: true }).waitFor({ timeout: 90000 })
  await page.screenshot({ path: path.join(output, 'same-bot-history.png'), animations: 'disabled' })
  record('same-bot-history-visible')
  assert.deepEqual(evidence.errors, [])
  record('PASS')
} catch (error) {
  record('FAILED', { message: error.message })
  if (page) { await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {}); fs.writeFileSync(path.join(output, 'failure-body.txt'), await page.locator('body').innerText().catch(() => '')) }
  throw error
} finally { await app.close(); log.end() }
