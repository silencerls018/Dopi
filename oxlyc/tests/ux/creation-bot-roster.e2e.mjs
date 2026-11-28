import { preview } from 'vite'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const harness = fs.readFileSync('tests/ux/hermes-bots-embed.e2e.mjs', 'utf8')
const start = harness.indexOf('  await page.addInitScript(() => {')
const end = harness.indexOf('\n  await page.goto(', start)
assert(start >= 0 && end > start)
const setup = harness.slice(start, end).replace('window.__botDelays = {}', "window.__botDelays = { 'oxlyc:profiles.list': 1500 }")
const server = await preview({ configFile: false, build: { outDir: path.resolve('.generated/hermes-desktop') }, preview: { host: '127.0.0.1', port: 0 } })
const browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge' })
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await new Function('page', `return (async () => { ${setup} })()`)(page)
  await page.goto(`${server.resolvedUrls.local[0]}?embed=bots&surface=creation&profile=film-director`)
  await page.waitForFunction(() => window.__botRpcCalls.some(call => call.method === 'profiles.list'))
  await page.evaluate(() => window.postMessage({ channel: 'oxlyc-hermes-capabilities', kind: 'open-bot-profile', profile: 'gaffer' }, '*'))
  await page.locator('[data-oxlyc-bot-title]').getByText('表演指导', { exact: true }).waitFor({ timeout: 20000 })
  assert.equal(await page.locator('[data-oxlyc-hermes-bots] > aside').count(), 0)
  assert.equal(await page.locator('[data-oxlyc-chat-loading]').count(), 0)
  assert.deepEqual(errors, [])
  console.log('PASS creation role request before roster hydration, correct native role and compact surface (isolated RPC fixtures).')
} finally { await browser.close(); await server.httpServer?.close() }
