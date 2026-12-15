import { preview } from 'vite'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import path from 'node:path'

const server = await preview({
  configFile: false,
  build: { outDir: path.resolve(process.env.OXLYC_HERMES_DESKTOP_DIST || '.generated/hermes-desktop') },
  preview: { host: '127.0.0.1', port: 0 },
})
let browser
const errors = []
try {
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge' })
  const page = await browser.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
  await page.addInitScript(() => {
    window.requests = []
    window.rpcRequests = []
    window.addEventListener('message', (event) => {
      const message = event.data
      if (message?.channel !== 'oxlyc-hermes-capabilities') return
      const payload = message.kind === 'bots' ? message.payload : { ...message.payload, kind: message.kind }
      const respond = result => window.postMessage({ channel: message.channel, kind: 'response', id: message.id, ok: true, result }, '*')
      if (payload.kind === 'prepare') { respond({ profile: 'oxlyc-smoke', storage: {} }); return }
      if (payload.kind === 'catalog-models') { respond({ providers: [], models: [] }); return }
      if (payload.kind === 'storage') { respond({}); return }
      if (payload.kind === 'rpc') {
        window.rpcRequests.push(payload)
        const results = {
          'profiles.list': { profiles: [{ name: 'oxlyc-smoke', title: '兼容性测试BOT', sessions: [], ui_meta: { 'hermes-bots': { title: '兼容性测试BOT' } } }], bot_mode_protocol: true },
          'profiles.sessions': { sessions: [] },
          'profiles.describe': { skills: [], toolsets: [], mcp_servers: [], soul: '' },
          'session.list': { sessions: [] },
          'session.create': { session_id: 'fixture-session', stored_session_id: 'fixture-stored', messages: [], inflight: null, info: {} },
          'session.resume': { session_id: 'fixture-session', stored_session_id: 'fixture-stored', messages: [], inflight: null, info: {} },
          'session.control.read': { control: { goal: null, loop: null, heartbeat: null, revision: 'test-0', updated_at: 0 } },
          'groups.capabilities': { driver: true, persistent_process: true },
          'groups.list': { rooms: [], next_offset: null },
          'model.options': { providers: [], models: [] },
          'mcp.catalog': { servers: [] },
          'commands.catalog': { commands: [] },
          'connectors.list': { available: true, connectors: [{ slug: 'smoke-connector', name: 'Smoke Connector', connected: false }] },
          'connectors.catalog': { connectors: [{ slug: 'smoke-connector', name: 'Smoke Connector', description: 'Official connector RPC fixture', category: 'other' }] },
          'connectors.accounts': { accounts: [] },
          'connectors.policy.get': { layers: [], effective: { mode: 'unrestricted' } },
          'mcp.servers.list': { servers: [] },
          'mcp.servers.status': { servers: [] },
        }
        respond(results[payload.method] || {})
        return
      }
      if (payload.kind !== 'api') return
      const request = message.kind === 'bots' ? { ...payload.request, profile: payload.profile } : message.payload
      window.requests.push(request)
      const pathname = new URL(request.path, 'http://localhost').pathname
      let result = {}
      if (pathname === '/api/skills') result = [{ name: 'compatibility-smoke', description: 'Pinned renderer skill', category: 'general', enabled: true }]
      if (pathname === '/api/skills/hub/official') result = { skills: [] }
      if (pathname === '/api/skills/content') result = { name: 'compatibility-smoke', content: '# Pinned renderer skill\nSmoke test content', path: 'skills/compatibility-smoke/SKILL.md' }
      if (pathname === '/api/tools/toolsets') result = [{ name: 'smoke-tool', label: 'Smoke Tool', description: 'Local tools fixture', enabled: true, configured: true, tools: ['smoke_tool'] }]
      if (pathname === '/api/tools/toolsets/smoke-tool/config') result = { name: 'smoke-tool', has_category: false, providers: [], active_provider: null }
      if (pathname === '/api/config') result = { config: { mcp_servers: {} } }
      if (pathname === '/api/mcp/servers') result = { servers: [] }
      if (pathname === '/api/mcp/catalog') result = { diagnostics: [], entries: [] }
      if (pathname === '/api/logs') result = { lines: [], file: 'mcp' }
      if (pathname === '/api/analytics/usage') result = { tools: [] }
      window.postMessage({ channel: message.channel, kind: 'response', id: message.id, ok: true, result }, '*')
    })
  })
  await page.route('https://hermes-agent.nousresearch.com/**', (route) => route.fulfill({ status: 200, body: '<html>Catalog fixture</html>', contentType: 'text/html' }))
  // The standalone capabilities route was retired; exercise the real profile
  // editor and its official embedded CapabilitiesView through the BOT bridge.
  await page.goto(`${server.resolvedUrls.local[0]}?embed=bots`)
  await page.locator('[data-roster-key="local::oxlyc-smoke"]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: /编辑|Edit/ }).click()
  await page.getByRole('button', { name: /^高级|^Advanced/ }).click()
  await page.getByRole('button', { name: /^(技能|Skills)\s*\d*$/ }).first().click()
  const skillSearch = page.locator('[data-catalog="skills"] input').first()
  if (await skillSearch.count()) await skillSearch.fill('compatibility-smoke')
  await page.getByText('Pinned renderer skill', { exact: true }).first().waitFor({ timeout: 15000 })
  if (await skillSearch.count()) await skillSearch.fill('')
  await page.getByRole('button', { name: /^(工具集|Tools)/ }).first().click()
  await page.getByText('Local tools fixture', { exact: true }).first().waitFor({ timeout: 10000 })
  await page.getByRole('button', { name: /^Connectors|连接器/ }).click()
  await page.locator('[data-connector="smoke-connector"]').waitFor()
  await page.waitForFunction(() => window.rpcRequests.some(request => request.method === 'connectors.policy.get'))
  const rpcRequests = await page.evaluate(() => window.rpcRequests)
  for (const method of ['connectors.list', 'connectors.catalog', 'connectors.accounts', 'connectors.policy.get']) {
    assert.ok(rpcRequests.some(request => request.method === method), `${method} must reach the parent RPC bridge`)
  }
  await page.getByRole('button', { name: /插件|Plugins/ }).first().click()
  const requests = await page.evaluate(() => window.requests)
  assert.ok(requests.some((request) => request.path === '/api/skills' && request.profile === 'oxlyc-smoke'))
  assert.ok(requests.every((request) => !request.method || request.method === 'GET'), 'Smoke test must not write settings')
  assert.ok(!rpcRequests.some(request => ['prompt.submit', 'profiles.configure', 'profiles.delete'].includes(request.method)), 'Capabilities smoke test must not generate or change profiles')
  assert.deepEqual(errors, [])
  console.log('Hermes capabilities loaded skills, tools, real Connectors RPC client and plugins without JavaScript errors')
} catch (error) {
  if (browser) {
    const page = browser.contexts()[0]?.pages()[0]
    if (page) {
      await page.getByText('Details', { exact: true }).click({ timeout: 1000 }).catch(() => {})
      console.error((await page.locator('body').innerText()).slice(0, 3500))
      console.error(errors.join('\n').slice(0, 4500))
      console.error(await page.evaluate(() => window.requests.map((request) => request.path)))
    }
  }
  throw error
} finally {
  await browser?.close()
  await new Promise((resolve) => server.httpServer.close(resolve))
}
