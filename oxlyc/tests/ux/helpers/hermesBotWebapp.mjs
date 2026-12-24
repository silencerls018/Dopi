import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import { createRequire } from 'node:module'
import { setTimeout as delay } from 'node:timers/promises'
import { selectedRuntime } from '../../../scripts/hermes-runtime-setup.mjs'
import { isolatedElectronLaunchOptions } from './electronFixture.mjs'

export function liveBotLaunchOptions(output, { paid = false, modelUrl = 'http://127.0.0.1:1/v1', reuseHome = false } = {}) {
  const root = process.cwd()
  const options = isolatedElectronLaunchOptions(root, output)
  const home = path.join(output, 'hermes-home')
  const runtime = selectedRuntime(path.resolve(root, '..'))
  for (const profile of ['', 'profiles/oxlyc', 'profiles/film-director', 'profiles/gaffer', 'profiles/cinematographer']) {
    const dest = path.join(home, profile)
    if (reuseHome) {
      assert.ok(fs.existsSync(path.join(dest, 'config.yaml')), 'The existing test profile must have a config')
      continue
    }
    fs.mkdirSync(dest, { recursive: true })
    if (paid) {
      for (const name of ['config.yaml', '.env']) {
        const source = path.resolve('../.runtime/hermes-home', profile, name)
        if (fs.existsSync(source)) fs.copyFileSync(source, path.join(dest, name))
      }
    } else {
      fs.writeFileSync(path.join(dest, 'config.yaml'), [
        'model:', '  default: fixture', '  provider: custom', '  base_url: ' + modelUrl, '  context_length: 64000',
        'providers:', '  oxlyc-loopback:', '    transport: chat_completions', '    base_url: ' + modelUrl,
        '    default_model: fixture', '    api_key: fixture-only', 'onboarding:', '  run: false', '',
      ].join('\n'))
      fs.writeFileSync(path.join(dest, '.env'), 'OPENAI_BASE_URL=' + modelUrl + '\nOPENAI_API_KEY=fixture-only\n')
    }
  }
  const env = { ...options.env, HERMES_HOME: home, HERMES_PROFILE: 'oxlyc', OXLYC_HERMES_PROFILE: 'oxlyc',
    OXLYC_HERMES_PYTHON: runtime.python, OXLYC_HERMES_SOURCE_DIR: runtime.sourceRoot,
    OXLYC_HERMES_DESKTOP_DIST: path.resolve('.generated/hermes-desktop'), OXLYC_CAPABILITY_DIR: path.join(output, 'capability'),
    HERMES_GATEWAY_LOCK_DIR: path.join(output, 'gateway-locks'), OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0',
    HERMES_DISABLE_LAZY_INSTALLS: '1', HERMES_DISABLE_UPDATE_CHECK: '1' }
  for (const key of ['ELECTRON_RUN_AS_NODE', 'VITE_DEV_SERVER_URL', 'OXLYC_DESKTOP_DEV', 'OXLYC_DISABLE_CAPABILITY_CORE', 'OXLYC_HERMES_EXECUTABLE']) delete env[key]
  if (!paid) for (const key of Object.keys(env)) if (/(?:API_KEY|BASE_URL|AUTH_TOKEN)$/.test(key)) delete env[key]
  return { executablePath: createRequire(import.meta.url)('electron'), args: options.args, cwd: root, timeout: 90000, env }
}

/** First-run setup can discover a provider locally without sending any model requests. */
export async function botModelCatalog(port = 0) {
  const server = http.createServer((request, response) => {
    if (request.method !== 'GET') { response.writeHead(405).end(); return }
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ object: 'list', data: [{ id: 'fixture', object: 'model', owned_by: 'local' }] }))
  })
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve))
  server.unref()
  return { url: 'http://127.0.0.1:' + server.address().port + '/v1', close: () => server.close() }
}

export function botWebappView(app) {
  return app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows().find(win => win.webContents.getURL().includes('/studio?'))
    const child = window?.contentView.children.find(view => view.webContents && !view.webContents.isDestroyed())
    if (!child) return null
    const url = URL.parse(child.webContents.getURL())
    return { id: child.webContents.id, origin: url?.origin, bounds: child.getBounds(), visible: child.getVisible() }
  })
}

export async function enterBotProject(page, projectId) {
  // The initial HashRouter redirect can otherwise abort the project navigation
  // when the test creates its workspace immediately after DOMContentLoaded.
  await page.waitForURL(url => url.hash.startsWith('#/studio'), { waitUntil: 'domcontentloaded' })
  await page.evaluate(() => {
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
  })
  const url = new URL(page.url())
  url.searchParams.set('step', 'generate')
  url.hash = '/studio?projectId=' + encodeURIComponent(projectId)
  await page.goto(url.toString())
  return page.getByRole('button', { name: /^(BOT 模式|BOT Mode)$/ })
}

export async function botComposer(web, onAction = () => {}) {
  const editor = web.locator('[data-slot="portal-composer-body"] [contenteditable="true"][aria-label*="Hermes"]:visible').first()
  const newChat = web.getByRole('button', { name: /new (chat|session)|新建聊天|新对话|新建对话/i }).first()
  const chats = web.getByRole('button', { name: /^(show chats|chats?|聊天|对话|显示聊天)$/i }).first()
  const welcome = web.getByRole('button', { name: /^(let[’']s get to work|开始工作|開始工作)$/i })
  const chooseLater = web.getByRole('button', { name: /choose a provider later|稍后再选择提供方|稍後再選擇提供方/i })
  const deadline = Date.now() + 90000
  let openedChats = false
  let createdChat = false
  while (Date.now() < deadline) {
    if (await welcome.isVisible()) { await welcome.click(); onAction('dismiss-introduction'); continue }
    if (await chooseLater.isVisible()) { await chooseLater.click(); onAction('skip-provider-setup'); continue }
    // The official startup overlay can briefly paint over an already mounted editor.
    if (await editor.isVisible() && await editor.click({ trial: true, timeout: 500 }).then(() => true, () => false)) return editor
    if (!createdChat && await newChat.isVisible()) {
      createdChat = await newChat.click({ timeout: 1000 }).then(() => true, () => false)
      if (createdChat) onAction('new-chat')
    } else if (!openedChats && await chats.isVisible()) {
      openedChats = await chats.click({ timeout: 1000 }).then(() => true, () => false)
      if (openedChats) onAction('open-chats')
    }
    await delay(200)
  }
  throw Error('The official chat composer did not become interactive.')
}

/** The isolated WebContentsView is a separate Playwright Page, even inside the same DOPI window. */
export async function waitForBotWebapp(app, page, projectId, { timeout = 180000, visible = true, onStage = () => {} } = {}) {
  const host = page.locator('[data-hermes-bot-webapp]')
  await host.waitFor({ timeout, state: visible ? 'visible' : 'attached' })
  assert.equal(await host.getAttribute('data-hermes-bot-webapp'), projectId)
  onStage('dopi-host')
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const error = await host.getByRole('alert').allTextContents()
    if (error.length) throw Error('Official Hermes BOT startup: ' + error[0])
    const child = await botWebappView(app)
    if (child) onStage('guest-created')
    if (child && child.visible === visible && /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(child.origin)) {
      onStage(visible ? 'native-view-visible' : 'native-view-hidden')
      const web = app.context().pages().find(candidate => candidate !== page && candidate.url().startsWith(child.origin + '/'))
      if (web && await web.evaluate(() => !location.pathname.includes('launch') &&
        Object.keys(sessionStorage).some(key => key.startsWith('hermes.webapp.session.') && sessionStorage.getItem(key)) &&
        Boolean(document.querySelector('#root')?.innerText.trim())).catch(() => false)) {
        onStage(visible ? 'official-content-visible' : 'official-content-ready-in-background')
        return web
      }
    }
    await delay(150)
  }
  throw Error(visible ? 'The authenticated official Hermes Webapp did not become visible in BOT mode.'
    : 'The official Hermes Webapp did not prepare in the background while the canvas was open.')
}
