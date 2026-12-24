// Read-only acceptance against a completed isolated real-model run. No prompts.
import { _electron } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

assert(process.env.OXLYC_CREATION_TEST_OUTPUT, 'Select the completed isolated creation BOT run')
const require = createRequire(import.meta.url), root = process.cwd()
const fixture = path.resolve(process.env.OXLYC_CREATION_TEST_OUTPUT)
const output = path.join(fixture, 'banner-followup'); fs.mkdirSync(output, { recursive: true })
const previous = JSON.parse(fs.readFileSync(path.join(fixture, 'evidence.json'), 'utf8'))
const deployment = JSON.parse(fs.readFileSync('../.runtime/hermes-deployment.json', 'utf8'))
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', HERMES_HOME: path.join(fixture, 'hermes'), HERMES_PROFILE: 'oxlyc', OXLYC_HERMES_PROFILE: 'oxlyc',
  OXLYC_ELECTRON_USER_DATA_DIR: path.join(fixture, 'user-data'), OXLYC_SETTINGS_DIR: path.join(fixture, 'settings'), OXLYC_PROJECTS_DIR: path.join(fixture, 'projects'),
  HERMES_GATEWAY_LOCK_DIR: path.join(fixture, 'locks'), OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0',
  OXLYC_HERMES_PYTHON: path.resolve('../.runtime', deployment.venvDirectory, 'Scripts/python.exe'),
  OXLYC_HERMES_SOURCE_DIR: path.resolve('../.runtime/hermes-agent-sources', deployment.sha) }
delete env.ELECTRON_RUN_AS_NODE; delete env.VITE_DEV_SERVER_URL; delete env.OXLYC_DESKTOP_DEV
const app = await _electron.launch({ executablePath: require('electron'), args: [path.join(fixture, 'main.cjs')], cwd: root, env, timeout: 90000 })
const result = { errors: [], layouts: [] }
let page
try {
  page = await app.firstWindow()
  page.on('pageerror', error => result.errors.push(error.message))
  await page.waitForFunction(() => Boolean(window.oxlycDesktop?.projects), undefined, { timeout: 90000 })
  await page.evaluate(id => { location.hash = `/studio?projectId=${id}` }, previous.project.id)
  await page.getByRole('button', { name: '创作', exact: true }).click({ timeout: 60000 })
  await page.getByRole('button', { name: '展开创作助手', exact: true }).click()
  await page.getByRole('button', { name: '剧组 BOT', exact: true }).click()
  const creation = page.frameLocator('iframe[title="创作区 BOT 对话"]')
  await creation.locator('[data-oxlyc-native-chat] [contenteditable="true"]').first().waitFor({ timeout: 150000 })
  const status = await page.evaluate(id => window.oxlycDesktop.kanban.agentStatus(id), previous.project.id)
  assert.equal(status.botUsage.available, true)
  assert(status.botUsage.totalTokens > 0, 'Recorded real-run usage must survive restart')
  result.usage = status.botUsage
  await page.waitForFunction(() => document.querySelector('.agent-banner__total')?.textContent.includes('BOT 累计'))
  const banner = page.locator('.agent-banner')
  assert.equal(await banner.count(), 1)
  assert.equal(await page.locator('.workbench-creation-ai .agent-banner').count(), 0)
  for (const width of [1440, 1024, 800]) {
    await page.setViewportSize({ width, height: 940 })
    const layout = await banner.evaluate(el => {
      const strip = el.querySelector('.agent-banner__strip'), total = el.querySelector('.agent-banner__total')
      return { width: innerWidth, height: el.getBoundingClientRect().height, wrap: getComputedStyle(strip).flexWrap,
        positions: [...strip.querySelectorAll('.agent-banner__role')].map(row => row.getBoundingClientRect().top),
        totalRight: total.getBoundingClientRect().right, totalText: total.textContent,
        pageOverflow: document.documentElement.scrollWidth > innerWidth }
    })
    assert.equal(layout.wrap, 'nowrap')
    assert(Math.max(...layout.positions) - Math.min(...layout.positions) < 2)
    assert(layout.height < 60)
    assert(layout.totalRight <= width + 1)
    assert.equal(layout.pageOverflow, false)
    result.layouts.push(layout)
    await page.screenshot({ path: path.join(output, `creation-${width}.png`), animations: 'disabled' })
  }
  await page.setViewportSize({ width: 1440, height: 940 })
  await banner.getByRole('button', { name: /^导演 / }).first().click()
  await page.locator('.agent-banner__details').getByText(`${status.botUsage.roles['film-director'].totalTokens.toLocaleString()} Token`, { exact: false }).waitFor()
  await page.screenshot({ path: path.join(output, 'exact-usage-details.png'), animations: 'disabled' })
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'BOT 模式', exact: true }).click()
  await page.getByRole('button', { name: '刷新 BOT 页面', exact: true }).waitFor()
  assert.equal(await banner.count(), 1)
  await page.evaluate(id => { location.hash = `/studio?projectId=${id}` }, previous.project.otherId)
  const other = await page.evaluate(id => window.oxlycDesktop.kanban.agentStatus(id), previous.project.otherId)
  assert.equal(other.botUsage?.totalTokens ?? 0, 0)
  result.otherProjectTokens = other.botUsage?.totalTokens ?? 0
  assert.deepEqual(result.errors, [])
  result.status = 'PASS'
  console.log(JSON.stringify(result))
} catch (error) {
  result.errors.push(error.message); result.status = 'FAILED'
  if (page && !page.isClosed()) await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {})
  throw error
} finally {
  fs.writeFileSync(path.join(output, 'evidence.json'), JSON.stringify(result, null, 2))
  await app.close()
}
