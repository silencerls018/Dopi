// Isolated real React/browser acceptance. IPC is memory-only; outbound traffic is blocked.
import { createRequire } from 'node:module'
import { chromium } from 'playwright'
import { createServer } from 'node:http'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const output = path.resolve(process.env.OXLYC_HERMES_SETTINGS_ARTIFACTS || path.join(root, '.artifacts/hermes-runtime-settings'))
const layoutOnly = process.env.OXLYC_HERMES_SETTINGS_LAYOUT_ONLY === '1'
mkdirSync(output, { recursive: true })
const require = createRequire(import.meta.url)
const { build } = createRequire(require.resolve('vite/package.json'))('esbuild')
const options = { absWorkingDir: root, entryPoints: ['tests/fixtures/hermes-runtime-settings-ui.tsx'], bundle: true,
  write: false, outdir: output, format: 'esm', target: 'es2022', jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
  loader: { '.woff2': 'dataurl', '.woff': 'dataurl', '.svg': 'dataurl', '.png': 'dataurl' } }
const current = await build(options)
const baseline = execFileSync('git', ['show', '16424c1b:oxlyc/src/workbench/settings/AgentRuntimeSettings.tsx'], { cwd: root, encoding: 'utf8' })
const original = await build({ ...options, plugins: [{ name: 'original-hermes-card', setup(builder) {
  builder.onLoad({ filter: /[/\\]AgentRuntimeSettings\.tsx$/ }, () => ({ contents: baseline, loader: 'tsx', resolveDir: path.join(root, 'src/workbench/settings') }))
} }] })
const assets = new Map()
for (const [name, result] of [['current', current], ['baseline', original]]) {
  assets.set(`/${name}.js`, { type: 'text/javascript', body: result.outputFiles.find(file => file.path.endsWith('.js')).text })
  assets.set(`/${name}.css`, { type: 'text/css', body: readFileSync(path.join(root, 'public/tailwind.generated.css'), 'utf8') + '\n' + (result.outputFiles.find(file => file.path.endsWith('.css'))?.text || '') })
}
const server = createServer((request, response) => {
  const url = new URL(request.url, 'http://127.0.0.1')
  const asset = assets.get(url.pathname)
  if (asset) { response.setHeader('Content-Type', asset.type); response.end(asset.body); return }
  const name = url.searchParams.get('baseline') === '1' ? 'baseline' : 'current'
  response.setHeader('Content-Type', 'text/html')
  response.end(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/${name}.css"></head><body style="margin:0"><div id="root"></div><script type="module" src="/${name}.js"></script></body></html>`)
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${server.address().port}`
let browser
const errors = [], outboundRequests = [], checks = [], layouts = []
try {
  browser = await chromium.launch({ headless: true, ...(!existsSync(chromium.executablePath()) ? { channel: 'msedge' } : {}) })
  const page = await browser.newPage({ viewport: { width: 900, height: 1000 } })
  page.setDefaultTimeout(8000)
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin === base || ['data:', 'blob:'].includes(url.protocol)) return route.continue()
    outboundRequests.push(url.origin); return route.abort()
  })
  const visit = async query => {
    await page.goto(`${base}/?${query}`)
    await page.locator('#settings-agent-runtime-title').waitFor()
    await page.getByText('Hermes Agent', { exact: true }).waitFor()
    await page.evaluate(() => document.fonts.ready)
  }
  const assertLayout = async label => {
    await page.evaluate(() => Promise.all(document.getAnimations()
      .filter(animation => animation.effect?.getTiming().iterations !== Infinity)
      .map(animation => animation.finished.catch(() => {}))))
    const layout = await page.evaluate(() => {
      const section = document.querySelector('section[aria-labelledby="settings-agent-runtime-title"]')
      const controls = [...section.querySelectorAll('button, input, select')].filter(element => {
        const box = element.getBoundingClientRect(); return box.width && box.height
      }).map(element => { const box = element.getBoundingClientRect(); return { text: element.textContent.trim(), x: box.x, y: box.y, width: box.width, height: box.height } })
      const overlaps = []
      for (let a = 0; a < controls.length; a++) for (let b = a + 1; b < controls.length; b++) {
        const one = controls[a], two = controls[b]
        if (Math.min(one.x + one.width, two.x + two.width) - Math.max(one.x, two.x) > 1 &&
          Math.min(one.y + one.height, two.y + two.height) - Math.max(one.y, two.y) > 1) overlaps.push([one.text, two.text])
      }
      return { viewport: innerWidth, scrollWidth: document.documentElement.scrollWidth,
        overflowingControls: controls.filter(box => box.x < -1 || box.x + box.width > innerWidth + 1), overlaps }
    })
    assert.ok(layout.scrollWidth <= layout.viewport + 1, `${label}: horizontal overflow ${JSON.stringify(layout)}`)
    assert.deepEqual(layout.overflowingControls, [], `${label}: controls escaped viewport`)
    assert.deepEqual(layout.overlaps, [], `${label}: overlapping controls`)
    layouts.push({ label, ...layout })
  }
  for (const width of [900, 600, 420]) {
    await page.setViewportSize({ width, height: 1000 })
    await visit('baseline=1&mode=legacy&state=ready')
    await page.getByText(/qoder-plus/).waitFor()
    await page.screenshot({ path: path.join(output, `baseline-ready-${width}.png`), fullPage: true })
    for (const state of ['ready', 'missing', 'downloading', 'error']) {
      await visit(`state=${state}&source=cnb`)
      if (state === 'ready') {
        await page.getByText(/qoder-plus/).waitFor()
        for (const feature of ['会话连续', '运行中纠偏', '工具进度', '浏览器控制']) assert.match(await page.locator('main').innerText(), new RegExp(feature))
        assert.match(await page.locator('main').innerText(), /v0\.22\.5/)
      }
      await page.getByRole('button', { name: '检查更新', exact: true }).waitFor()
      assert.equal(await page.getByRole('button', { name: /下载绿色版|下载并切换到稳定版/ }).count(), 0)
      await page.getByRole('button', { name: '最新', exact: true }).waitFor()
      assert.match(await page.locator('main').innerText(), /导演与摄影指导的文字推理/)
      assert.match(await page.locator('main').innerText(), /同步更新 Hermes 后端/)
      await assertLayout(`${state}-${width}`)
      await page.screenshot({ path: path.join(output, `${state}-${width}.png`), fullPage: true })
    }
  }
  checks.push('Original Hermes title, metadata, features, check action, channel/progress and compatibility layout preserved; 12 responsive state layouts fit')
  if (layoutOnly) {
    assert.deepEqual(errors, [])
    assert.deepEqual(outboundRequests, [])
    writeFileSync(path.join(output, 'layout-preliminary.json'), JSON.stringify({ layoutPassed: true, workflowAcceptance: false,
      checkedAt: new Date().toISOString(), checks, layouts, baseline: '16424c1b',
      scope: 'Layout only while stable/latest download behavior is being updated; no final workflow acceptance',
      externalRequests: 0, realAccountOperations: 0, modelCalls: 0, servicesStarted: 0 }, null, 2))
    console.log(JSON.stringify({ layoutPassed: true, workflowAcceptance: false, layouts: layouts.length, output }))
  } else {
  await page.setViewportSize({ width: 900, height: 1000 })
  await visit('state=missing')
  assert.equal(await page.getByRole('radio', { name: 'CNB', exact: true }).getAttribute('aria-checked'), 'true')
  assert.match(await page.locator('main').innerText(), /CNB.*新版.*GitHub.*旧版 0\.23\.1/)
  await visit('state=missing&language=en')
  assert.match(await page.locator('main').innerText(), /CNB.*newer release.*GitHub.*legacy version 0\.23\.1/)
  await visit('state=missing&source=github')
  assert.equal(await page.getByRole('radio', { name: 'GitHub', exact: true }).getAttribute('aria-checked'), 'true')
  checks.push('CNB is selected by default, saved GitHub preferences are retained and both languages distinguish the legacy release')
  assert.equal(await page.getByRole('button', { name: '下载绿色版', exact: true }).count(), 0)
  assert.equal(await page.getByRole('button', { name: '检查更新', exact: true }).isDisabled(), false)
  await page.getByRole('radio', { name: 'CNB', exact: true }).click()
  await page.waitForFunction(() => window.hermesRuntimeFixture.calls.source.length === 1)
  assert.equal(await page.getByRole('radio', { name: 'CNB', exact: true }).getAttribute('aria-checked'), 'true')
  assert.deepEqual(await page.evaluate(() => ({ prepare: window.hermesRuntimeFixture.calls.prepare, repair: window.hermesRuntimeFixture.calls.repair })), { prepare: 0, repair: 0 })
  await page.evaluate(() => { window.hermesRuntimeFixture.failSource = true })
  await page.getByRole('radio', { name: 'GitHub', exact: true }).click()
  await page.getByText('未能切换下载来源，请稍后重试。', { exact: true }).waitFor()
  assert.equal(await page.getByRole('radio', { name: 'CNB', exact: true }).getAttribute('aria-checked'), 'true')
  await page.evaluate(() => { window.hermesRuntimeFixture.failSource = false })
  await page.getByRole('button', { name: '检查更新', exact: true }).click()
  await page.getByRole('button', { name: '下载绿色版', exact: true }).click()
  await page.waitForFunction(() => window.hermesRuntimeFixture.calls.install === 1)
  assert.deepEqual(await page.evaluate(() => ({ prepare: window.hermesRuntimeFixture.calls.prepare, channels: window.hermesRuntimeFixture.calls.installChannels })), { prepare: 0, channels: ['stable'] })
  await page.getByText(/qoder-plus/).waitFor()
  assert.equal(await page.getByRole('button', { name: '下载绿色版', exact: true }).count(), 0)
  assert.equal(await page.getByRole('button', { name: '修复运行环境', exact: true }).isVisible(), false)
  await page.locator('[data-runtime-maintenance] > summary').click()
  await page.getByRole('button', { name: '修复运行环境', exact: true }).click()
  await page.waitForFunction(() => window.hermesRuntimeFixture.calls.repair === 1)
  checks.push('Missing runtime checks stable first; confirmed CNB selection and failed source preservation; green download calls installUpdate(stable), never prepare; repair remains an explicit collapsed maintenance action')
  await visit('state=downloading')
  assert.equal(await page.getByRole('radio', { name: 'CNB', exact: true }).isDisabled(), true)
  assert.equal(await page.getByRole('radio', { name: 'GitHub', exact: true }).isDisabled(), true)
  assert.equal(await page.getByRole('button', { name: '检查更新', exact: true }).isDisabled(), true)
  assert.equal(await page.getByRole('button', { name: '最新', exact: true }).isDisabled(), true)
  await page.evaluate(() => window.hermesRuntimeFixture.setStatus({ source: 'cnb', phase: 'ready', version: '0.22.5' }))
  await page.getByText(/qoder-plus/).waitFor()
  assert.equal(await page.getByRole('radio', { name: 'CNB', exact: true }).getAttribute('aria-checked'), 'true')
  checks.push('Busy downloads disable source/update controls; external source status updates are reflected')
  await visit('state=ready')
  await page.getByRole('button', { name: '检查更新', exact: true }).click()
  await page.getByText('当前已使用 Dopi 绿色稳定版', { exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: '下载绿色版', exact: true }).count(), 0)
  assert.deepEqual(await page.evaluate(() => window.hermesRuntimeFixture.calls.checkChannels), ['stable'])
  checks.push('Already matching stable runtime does not offer a download')
  await visit('state=ready&available=1&source=github')
  await page.getByText(/qoder-plus/).waitFor()
  assert.equal(await page.getByRole('button', { name: '下载绿色版', exact: true }).count(), 0)
  await page.getByRole('button', { name: '检查更新', exact: true }).click()
  await page.waitForFunction(() => window.hermesRuntimeFixture.calls.check === 1)
  await page.getByRole('button', { name: '下载绿色版', exact: true }).waitFor()
  await page.getByRole('radio', { name: 'CNB', exact: true }).click()
  await page.waitForFunction(() => window.hermesRuntimeFixture.calls.source.length === 1)
  assert.equal(await page.getByRole('button', { name: '下载绿色版', exact: true }).count(), 0)
  await page.getByRole('button', { name: '检查更新', exact: true }).click()
  await page.getByRole('button', { name: '下载绿色版', exact: true }).waitFor()
  await page.screenshot({ path: path.join(output, 'stable-download-available.png'), fullPage: true })
  checks.push('Changing source clears the old update candidate')
  await page.getByRole('button', { name: '最新', exact: true }).click()
  assert.equal(await page.getByRole('button', { name: '最新', exact: true }).getAttribute('aria-pressed'), 'true')
  assert.equal(await page.getByRole('radiogroup', { name: '下载来源', exact: true }).count(), 0)
  await page.getByText('下载来源：Hermes 官方', { exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: '立即更新', exact: true }).isDisabled(), true)
  await page.getByRole('button', { name: '检查更新', exact: true }).click()
  await page.waitForFunction(() => [...document.querySelectorAll('button')].some(button => button.textContent.trim() === '立即更新' && !button.disabled))
  await page.getByRole('button', { name: '立即更新', exact: true }).click()
  await page.getByText('当前已是 Hermes 官方最新版本', { exact: true }).waitFor()
  assert.deepEqual(await page.evaluate(() => window.hermesRuntimeFixture.calls.installChannels), ['latest'])
  await assertLayout('latest-ready-900')
  await page.screenshot({ path: path.join(output, 'official-latest-ready.png'), fullPage: true })
  checks.push('Latest hides mirror choices, checks official latest and installs/switches in-app through installUpdate(latest)')
  await visit('state=ready&distribution=official')
  await page.getByRole('button', { name: '检查更新', exact: true }).click()
  await page.getByRole('button', { name: '下载并切换到稳定版', exact: true }).waitFor()
  await page.screenshot({ path: path.join(output, 'official-to-stable-available.png'), fullPage: true })
  await page.getByRole('button', { name: '下载并切换到稳定版', exact: true }).click()
  await page.getByText('当前已使用 Dopi 绿色稳定版', { exact: true }).waitFor()
  assert.deepEqual(await page.evaluate(() => window.hermesRuntimeFixture.calls.installChannels), ['stable'])
  checks.push('Official-to-stable candidate explicitly offers download and switch to the green stable release')
  await visit('state=missing')
  await page.evaluate(() => { window.hermesRuntimeFixture.holdCheck = true })
  await page.getByRole('button', { name: '检查更新', exact: true }).click()
  await page.waitForFunction(() => window.hermesRuntimeFixture.calls.check === 1)
  await page.getByRole('button', { name: '最新', exact: true }).click()
  await page.evaluate(() => window.hermesRuntimeFixture.resolveCheck())
  await page.getByRole('button', { name: '检查更新', exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: '下载绿色版', exact: true }).count(), 0)
  assert.equal(await page.getByRole('button', { name: '立即更新', exact: true }).isDisabled(), true)
  assert.equal(await page.getByText(/可下载绿色稳定版/).count(), 0)
  assert.equal(await page.evaluate(() => window.hermesRuntimeFixture.calls.install), 0)
  checks.push('A late stable check response cannot populate or enable actions after switching to latest')
  await visit('state=ready&available=1')
  await page.evaluate(() => { window.hermesRuntimeFixture.failInstall = true })
  await page.getByRole('button', { name: '检查更新', exact: true }).click()
  await page.getByRole('button', { name: '下载绿色版', exact: true }).click()
  await page.getByText('FIXTURE_INSTALL_FAILED', { exact: true }).waitFor()
  await page.evaluate(() => { window.hermesRuntimeFixture.failInstall = false })
  await page.getByRole('button', { name: '下载绿色版', exact: true }).click()
  await page.getByText('当前已使用 Dopi 绿色稳定版', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => window.hermesRuntimeFixture.calls.install), 2)
  checks.push('Failed green installation exposes diagnostics, keeps the selected target and supports explicit retry')
  await visit('state=missing&paid=0')
  await page.getByRole('button', { name: '检查更新', exact: true }).click()
  await page.getByRole('button', { name: '下载绿色版', exact: true }).click()
  await page.getByText('当前已使用 Dopi 绿色稳定版', { exact: true }).waitFor()
  assert.deepEqual(await page.evaluate(() => ({ check: window.hermesRuntimeFixture.calls.check, install: window.hermesRuntimeFixture.calls.install, redeem: window.hermesRuntimeFixture.calls.redeem })), { check: 1, install: 1, redeem: 0 })
  assert.equal(await page.locator('[data-invitation-dialog]').count(), 0)
  checks.push('An authenticated uninvited account can check and install its first missing stable runtime without the paid invitation gate')
  await visit('state=missing&paid=0')
  await page.evaluate(() => { window.hermesRuntimeFixture.failInstall = true })
  await page.getByRole('button', { name: '检查更新', exact: true }).click()
  await page.getByRole('button', { name: '下载绿色版', exact: true }).click()
  await page.getByText('FIXTURE_INSTALL_FAILED', { exact: true }).waitFor()
  await page.evaluate(() => { window.hermesRuntimeFixture.failInstall = false })
  await page.getByRole('button', { name: '下载绿色版', exact: true }).click()
  await page.getByText('当前已使用 Dopi 绿色稳定版', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => window.hermesRuntimeFixture.calls.install), 2)
  assert.equal(await page.locator('[data-invitation-dialog]').count(), 0)
  checks.push('A main-process confirmed initial stable install can retry a failed download without adding an invitation gate')
  await visit('state=missing&paid=0&channel=latest')
  await page.getByRole('button', { name: '检查更新', exact: true }).click()
  await page.waitForFunction(() => window.hermesRuntimeFixture.calls.check === 1)
  assert.equal(await page.locator('[data-invitation-dialog]').count(), 0)
  await visit('state=ready&paid=0')
  await page.getByRole('button', { name: '检查更新', exact: true }).click()
  await page.waitForFunction(() => window.hermesRuntimeFixture.calls.check === 1)
  assert.equal(await page.locator('[data-invitation-dialog]').count(), 0)
  assert.equal(await page.evaluate(() => window.hermesRuntimeFixture.calls.redeem), 0)
  checks.push('V7 stable and latest updates require no product account or invitation')
  await visit('state=ready&language=en')
  await page.getByText(/qoder-plus/).waitFor()
  await page.setViewportSize({ width: 420, height: 1100 })
  await assertLayout('ready-en-420')
  await page.screenshot({ path: path.join(output, 'ready-en-420.png'), fullPage: true })
  await page.getByRole('button', { name: 'Latest', exact: true }).click()
  assert.equal(await page.getByRole('button', { name: 'Latest', exact: true }).getAttribute('aria-pressed'), 'true')
  await assertLayout('latest-en-420')
  await page.screenshot({ path: path.join(output, 'latest-en-420.png'), fullPage: true })
  assert.equal(await page.locator('.connection-policy').count(), 0)
  checks.push('English narrow layout works without removed automation policy controls')
  assert.deepEqual(errors, [])
  assert.deepEqual(outboundRequests, [])
  const result = { passed: true, checkedAt: new Date().toISOString(), checks, layouts, baseline: '16424c1b',
    scope: 'Real React settings in headless browser with in-memory IPC and blocked outbound traffic',
    externalRequests: 0, realAccountOperations: 0, modelCalls: 0, servicesStarted: 0 }
  writeFileSync(path.join(output, 'result.json'), JSON.stringify(result, null, 2))
  console.log(JSON.stringify({ passed: true, checks: checks.length, layouts: layouts.length, output }))
  }
} finally {
  await browser?.close()
  await new Promise(resolve => server.close(resolve))
}
