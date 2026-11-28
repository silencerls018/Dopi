import { _electron } from 'playwright'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

const require = createRequire(import.meta.url)
const output = path.resolve(`.artifacts/skills-hub-${Date.now()}`)
fs.mkdirSync(output, { recursive: true })
const fixture = path.join(output, 'host.html')
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: path.join(output, 'settings'), OXLYC_SETTINGS_DIR: path.join(output, 'settings'),
  OXLYC_PROJECTS_DIR: path.join(output, 'projects'), HERMES_HOME: path.join(output, 'hermes-home') }
delete env.ELECTRON_RUN_AS_NODE
const app = await _electron.launch({ executablePath: require('electron'), args: ['.'], cwd: process.cwd(), env, timeout: 90000 })
const diagnostics = []
try {
  const page = await app.firstWindow()
  const rendererUrl = await page.evaluate(() => window.oxlycDesktop.bots.rendererUrl())
  fs.writeFileSync(fixture, '<!doctype html><iframe title="Hermes" src="' + rendererUrl + '?embed=capabilities&profile=hub-test" style="width:100%;height:95vh"></iframe>')
  page.setDefaultTimeout(20000)
  page.on('console', message => { if (message.type() === 'error') diagnostics.push(message.text()) })
  page.on('requestfailed', request => diagnostics.push(`${request.url()}: ${request.failure()?.errorText}`))
  page.on('response', response => {
    if (/\/docs\/api\/skills/.test(response.url())) console.log('CATALOG_RESPONSE', response.status(), response.url())
  })
  await page.addInitScript(() => {
    window.hubRequests = []
    window.addEventListener('message', event => {
      const message = event.data
      if (message?.channel !== 'oxlyc-hermes-capabilities' || message.kind !== 'api') return
      window.hubRequests.push(message.payload)
      const pathname = new URL(message.payload.path, 'http://fixture').pathname
      const result = pathname === '/api/skills' ? [{ name: 'hub-fixture', enabled: true, description: 'Installed skill', category: 'general' }]
        : pathname === '/api/skills/hub/official' ? { skills: [] }
        : pathname === '/api/skills/content' ? { content: '# Hub fixture', name: 'hub-fixture' }
        : pathname === '/api/tools/toolsets' ? []
        : pathname === '/api/config' ? { config: { mcp_servers: {} } }
        : pathname === '/api/mcp/servers' ? { servers: [] }
        : pathname === '/api/analytics/usage' ? { tools: [] } : {}
      event.source.postMessage({ channel: message.channel, kind: 'response', id: message.id, ok: true, result }, '*')
    })
  })
  if (process.env.OXLYC_HUB_FIXTURE === '1') {
    await page.route('https://hermes-agent.nousresearch.com/**', route => route.fulfill({
      status: 200, contentType: 'text/html',
      headers: { 'Content-Security-Policy': "frame-ancestors 'self' file: http://127.0.0.1:* http://localhost:*; script-src 'unsafe-inline'", 'X-Frame-Options': 'DENY' },
      body: '<h1>Official Skills Hub fixture</h1><button onclick="parent.postMessage({type:\'hermes-skill-pick\',name:\'test-skill\',identifier:\'test-skill\'},\'*\')">Add to this Agent</button>' }))
  }
  await page.goto(pathToFileURL(fixture).href)
  const frame = page.frameLocator('iframe[title="Hermes"]')
  await frame.getByText('hub-fixture', { exact: true }).first().waitFor()
  const hub = frame.frameLocator('iframe[title="技能中心"]')
  const inner = await frame.locator('iframe').getAttribute('src')
  console.log('HUB_SOURCE', inner)
  if (process.env.OXLYC_HUB_FIXTURE === '1') {
    await hub.getByRole('heading', { name: 'Official Skills Hub fixture' }).waitFor()
    await frame.locator('body').evaluate(() => {
      const source = document.querySelector('iframe').contentWindow
      const data = { type: 'hermes-skill-pick', name: 'untrusted-skill' }
      window.dispatchEvent(new MessageEvent('message', { origin: 'https://hermes-agent.nousresearch.com', source: window, data }))
      window.dispatchEvent(new MessageEvent('message', { origin: 'https://untrusted.example', source, data }))
    })
    // Chromium's scaled nested iframe hit-testing is unreliable in Playwright;
    // dispatch the actual card action to exercise its postMessage/host pipeline.
    await hub.getByRole('button', { name: 'Add to this Agent' }).evaluate(button => button.click())
    await page.waitForFunction(() => window.hubRequests.some(request => request.method === 'POST' && JSON.stringify(request.body).includes('test-skill')))
    const requests = await page.evaluate(() => window.hubRequests.filter(request => request.method === 'POST'))
    assert(requests.every(request => request.profile === 'hub-test'))
    assert(!JSON.stringify(requests).includes('untrusted-skill'))
    await frame.getByRole('button', { name: '重试', exact: true }).click()
    await hub.getByRole('heading', { name: 'Official Skills Hub fixture' }).waitFor()
    console.log('PASS preserved remote CSP, official picker selection, owning profile, message-source validation and retry')
  } else {
    const card = hub.locator('h3[class*="cardTitle"]').first()
    await card.waitFor({ timeout: 60000 })
    await card.evaluate(element => element.click())
    await hub.getByRole('button', { name: /Add to this Agent/ }).first().waitFor()
    await hub.getByRole('button', { name: /Add to this Agent/ }).first().scrollIntoViewIfNeeded()
    console.log('LIVE_HUB', (await hub.locator('body').innerText()).slice(0, 1200))
    assert(!diagnostics.some(text => /frame-ancestors|X-Frame-Options|frame-src/.test(text)), diagnostics.join('\n'))
    assert.equal((await page.evaluate(() => window.hubRequests.filter(request => request.method === 'POST'))).length, 0)
    console.log('PASS live official hub inside production loopback nested frame; no installations')
  }
  await page.screenshot({ path: path.join(output, 'hub.png'), timeout: 10000 })
  console.log('EVIDENCE', output)
} catch (error) {
  console.error('HUB_DIAGNOSTICS', JSON.stringify(diagnostics))
  const page = app.windows()[0]
  if (page) {
    console.error('HUB_BODY', (await page.frameLocator('iframe[title="Hermes"]').frameLocator('iframe[title="技能中心"]').locator('body').innerText({ timeout: 2000 }).catch(() => '')).slice(0, 1800))
    await page.screenshot({ path: path.join(output, 'failure.png'), timeout: 10000 }).catch(() => {})
  }
  throw error
} finally { await app.close() }
