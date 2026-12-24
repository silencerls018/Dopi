// Reopen a completed isolated live run: no prompt submission or new model work.
import { _electron } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

assert(process.env.OXLYC_CREATION_TEST_OUTPUT, 'Point to an isolated creation-bot-live output')
const require = createRequire(import.meta.url)
const root = process.cwd(), output = path.resolve(process.env.OXLYC_CREATION_TEST_OUTPUT)
const previous = JSON.parse(fs.readFileSync(path.join(output, 'evidence.json'), 'utf8'))
assert(previous.stages.some(row => row.stage === 'real-crew-delivered'))
const deployment = JSON.parse(fs.readFileSync('../.runtime/hermes-deployment.json', 'utf8'))
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', HERMES_HOME: path.join(output, 'hermes'), HERMES_PROFILE: 'oxlyc', OXLYC_HERMES_PROFILE: 'oxlyc',
  OXLYC_ELECTRON_USER_DATA_DIR: path.join(output, 'user-data'), OXLYC_SETTINGS_DIR: path.join(output, 'settings'), OXLYC_PROJECTS_DIR: path.join(output, 'projects'),
  HERMES_GATEWAY_LOCK_DIR: path.join(output, 'locks'), OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0',
  OXLYC_HERMES_PYTHON: path.resolve('../.runtime', deployment.venvDirectory, 'Scripts/python.exe'),
  OXLYC_HERMES_SOURCE_DIR: path.resolve('../.runtime/hermes-agent-sources', deployment.sha) }
delete env.ELECTRON_RUN_AS_NODE; delete env.VITE_DEV_SERVER_URL; delete env.OXLYC_DESKTOP_DEV
const app = await _electron.launch({ executablePath: require('electron'), args: [path.join(output, 'main.cjs')], cwd: root, env, timeout: 90000 })
const result = { stages: [], errors: [] }
const record = stage => { result.stages.push(stage); fs.writeFileSync(path.join(output, 'resume-evidence.json'), JSON.stringify(result, null, 2)); console.log(stage) }
let page
try {
  page = await app.firstWindow()
  page.on('pageerror', error => result.errors.push(error.message))
  page.on('dialog', dialog => { void dialog.accept() })
  await page.waitForFunction(() => Boolean(window.oxlycDesktop?.projects), undefined, { timeout: 90000 })
  await page.evaluate(id => { location.hash = `/studio?projectId=${id}` }, previous.project.id)
  await page.getByRole('button', { name: '创作', exact: true }).click({ timeout: 60000 })
  await page.getByRole('button', { name: '展开创作助手', exact: true }).click()
  await page.getByRole('button', { name: '剧组 BOT', exact: true }).click()
  const creation = page.frameLocator('iframe[title="创作区 BOT 对话"]')
  const chat = creation.locator('[data-oxlyc-native-chat]')
  const prompt = '走流程，不用美术。只交付视频提示词草稿到当前画布，不生成图片、视频或音频。'
  await chat.getByText(prompt, { exact: true }).waitFor({ timeout: 150000 })
  const composer = chat.locator('[contenteditable="true"]').first()
  await composer.fill('仅属于导演的未发送草稿')
  await page.getByRole('button', { name: '切换创作角色', exact: true }).click()
  await page.getByRole('menuitemradio').filter({ hasText: '摄影指导' }).getByRole('button').first().click()
  await creation.locator('[data-oxlyc-bot-title]').getByText('摄影指导', { exact: true }).waitFor({ timeout: 90000 })
  assert.equal(await composer.innerText(), '')
  await page.getByRole('button', { name: '切换创作角色', exact: true }).click()
  await page.getByRole('menuitemradio').filter({ hasText: '导演组' }).getByRole('button').first().click()
  await creation.locator('[data-oxlyc-bot-title]').getByText('导演', { exact: true }).waitFor({ timeout: 90000 })
  assert.equal(await composer.innerText(), '仅属于导演的未发送草稿')
  record('reopened-history-and-role-drafts-preserved')
  await page.getByRole('button', { name: '此前创作区聊天记录', exact: true }).click()
  await page.locator('[data-creation-history]').getByText('此前讨论必须完整保留：窗边自然光。', { exact: true }).waitFor()
  await page.getByRole('button', { name: '返回 BOT 对话', exact: true }).click()
  await page.screenshot({ path: path.join(output, 'reopened-creation.png'), animations: 'disabled' })
  await page.getByRole('button', { name: 'BOT 模式', exact: true }).click()
  await page.frameLocator('iframe[title="Hermes 官方 Bots 与群聊"]').locator('[data-oxlyc-native-chat]').getByText(prompt, { exact: true }).waitFor({ timeout: 150000 })
  record('reopened-bot-and-creation-share-history')
  await page.getByRole('button', { name: '创作', exact: true }).click()
  await page.evaluate(id => { location.hash = `/studio?projectId=${id}` }, previous.project.otherId)
  await page.locator('.workbench-shell__body[aria-busy="false"]').waitFor()
  const expand = page.getByRole('button', { name: '展开创作助手', exact: true })
  if (await expand.isVisible()) await expand.click()
  await page.getByRole('button', { name: '剧组 BOT', exact: true }).click()
  await creation.locator('[data-oxlyc-native-chat] [contenteditable="true"]').first().waitFor({ timeout: 150000 })
  assert.equal(await creation.getByText(prompt, { exact: true }).count(), 0)
  await page.getByRole('button', { name: '此前创作区聊天记录', exact: true }).click()
  await page.locator('[data-creation-history]').getByText('本项目没有此前的创作区聊天记录。当前聊天保存在同一项目的 BOT 会话中。', { exact: true }).waitFor()
  assert(!fs.existsSync(path.join(output, 'project-b/.oxlyc/crew-inputs')))
  assert(!fs.existsSync(path.join(output, 'project-b/.oxlyc/crew-deliveries')))
  record('other-project-has-no-chat-source-or-delivery-leak')
  await page.evaluate(id => { location.hash = `/studio?projectId=${id}` }, previous.project.id)
  await page.getByRole('button', { name: '画布', exact: true }).click()
  const saved = JSON.parse(fs.readFileSync(path.join(previous.project.directory, '.oxlyc/project.json'), 'utf8'))
  const node = saved.payload.generationCanvas.nodes.find(node => node.kind === 'video' && node.prompt?.includes('等一下'))
  assert(node?.prompt.includes('等一下'))
  await page.locator(`.generation-canvas-v2-node[data-node-id="${node.id}"]`).waitFor({ timeout: 60000 })
  await page.getByText('正在准备你的画布', { exact: true }).waitFor({ state: 'hidden', timeout: 60000 })
  await page.screenshot({ path: path.join(output, 'reopened-canvas.png'), animations: 'disabled' })
  record('delivered-node-visible-after-restart-and-project-roundtrip')
  const deliveries = path.join(previous.project.directory, '.oxlyc/crew-deliveries')
  result.deliveries = fs.readdirSync(deliveries).map(name => JSON.parse(fs.readFileSync(path.join(deliveries, name, 'state.json'), 'utf8')))
    .map(state => ({ status: state.status, issues: state.issues, revisions: Object.fromEntries(Object.entries(state.sources).map(([role, source]) => [role, source.revision])), nodeIds: state.nodeIds }))
  assert(result.deliveries.every(state => state.status === 'delivered' && state.issues.length === 0))
  record('final-revisions-delivered-without-duplicates')
  assert.deepEqual(result.errors, [])
  record('PASS')
} catch (error) {
  result.errors.push(error.message); record('FAILED')
  if (page && !page.isClosed()) {
    await page.screenshot({ path: path.join(output, 'resume-failure.png') }).catch(() => {})
    fs.writeFileSync(path.join(output, 'resume-failure-body.txt'), await page.locator('body').innerText())
  }
  throw error
} finally { await app.close() }
