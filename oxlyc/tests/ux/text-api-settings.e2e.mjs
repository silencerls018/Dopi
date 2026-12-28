// Headless interaction regression: actual React settings, mocked IPC only. No model calls.
import { createRequire } from 'node:module'
import { chromium } from 'playwright'
import { createServer } from 'node:http'
import { mkdtempSync, existsSync, readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const require = createRequire(import.meta.url)
const { build } = createRequire(require.resolve('vite/package.json'))('esbuild')
const artifact = mkdtempSync(path.join(os.tmpdir(), 'oxlyc-text-api-ui-'))
const bundle = await build({ absWorkingDir: root, entryPoints: ['tests/fixtures/text-api-settings-ui.tsx'], bundle: true, write: false, outdir: artifact, format: 'esm', target: 'es2022', jsx: 'automatic', loader: { '.png': 'dataurl' }, define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' } })
const js = bundle.outputFiles.find(file => file.path.endsWith('.js')).text
const css = readFileSync(path.join(root, 'public/tailwind.generated.css'), 'utf8') + (bundle.outputFiles.find(file => file.path.endsWith('.css'))?.text || '')
const server = createServer((request, response) => {
  const isJs = request.url === '/app.js'; const isCss = request.url === '/app.css'
  response.setHeader('Content-Type', isJs ? 'text/javascript' : isCss ? 'text/css' : 'text/html')
  response.end(isJs ? js : isCss ? css : '<html lang="zh-CN"><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>')
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
let browser
let passed = 0
try {
  browser = await chromium.launch({ headless: true, ...(!existsSync(chromium.executablePath()) ? { channel: 'msedge' } : {}) })
  const page = await browser.newPage({ viewport: { width: 1100, height: 1100 } })
  const errors = []; page.on('pageerror', error => { errors.push(error.message); console.error('UI error:', error.message) })
  await page.goto(`http://127.0.0.1:${server.address().port}/?projectId=test-ui`)
  const select = async (label, option, nth = 0) => {
    await page.getByRole('button', { name: label, exact: true }).nth(nth).click()
    await page.getByRole('option', { name: option, exact: true }).click()
  }
  await page.getByText('通用文本 API（默认）', { exact: true }).waitFor()
  await select('选择已接入的文本模型', '平台 B · 文本模型')
  await page.getByText('已同步到所有 BOT；正在回复的下一轮生效。', { exact: true }).waitFor()
  await page.getByText(/当前通用 API：平台 B/).waitFor(); passed++
  const save = page.getByRole('button', { name: '保存连接', exact: true })
  await select('角色对话 API', '选择已接入的文本 API')
  await select('选择已接入的文本模型', '平台 C · 文本模型', 1)
  await save.click()
  await page.waitForFunction(() => window.testApiState.roles.director.catalogVendorKey === 'C'); passed++
  await page.getByRole('button', { name: '选择角色', exact: true }).click()
  const gaffer = page.getByRole('option', { name: '灯光师', exact: true })
  await gaffer.waitFor()
  assert.equal(await page.getByRole('option', { name: '剪辑师', exact: true }).count(), 0, 'New roles inherit the global API without a dedicated editor'); passed++
  await gaffer.click()
  await page.getByText(/当前通用 API：平台 B/).waitFor(); passed++
  await select('选择角色', '导演')
  await page.getByRole('button', { name: '选择已接入的文本模型', exact: true }).nth(1).waitFor()
  assert.match(await page.getByRole('button', { name: '选择已接入的文本模型', exact: true }).nth(1).innerText(), /平台 C/); passed++
  await select('角色对话 API', '使用自定义 API')
  const key = page.getByPlaceholder('API Key', { exact: true })
  assert.equal(await key.inputValue(), 'fake-manual'); passed++
  await page.getByPlaceholder('模型名称，例如 gpt-4o', { exact: true }).fill('edited-model')
  await save.click()
  await page.waitForFunction(() => window.testApiState.roles.director.customApiModel === 'edited-model'); passed++
  const endpoint = page.getByPlaceholder(/^API 地址/)
  await endpoint.fill('https://replacement.example/v1')
  assert.equal(await key.inputValue(), '')
  assert.equal(await save.isDisabled(), true)
  await key.fill('replacement-key')
  assert.equal(await save.isEnabled(), true)
  const presets = page.locator('[data-project-role-apis] details')
  await presets.locator('summary').click()
  const preset = presets.getByRole('button').first()
  const newEndpoint = await preset.getAttribute('title')
  await preset.click()
  assert.equal(await endpoint.inputValue(), newEndpoint)
  assert.equal(await key.inputValue(), '')
  assert.equal(await save.isDisabled(), true)
  assert.deepEqual(await page.evaluate(() => window.testApiState.requests), [], 'Presets never send automatic model or connection requests'); passed++
  await select('角色对话 API', '使用通用 API')
  await save.click()
  await page.waitForFunction(() => window.testApiState.roles.director.apiMode === 'general'); passed++
  const patches = await page.evaluate(() => window.testApiState.patches)
  assert.deepEqual(patches.map(patch => patch.apiMode), ['catalog', 'custom', 'general'])
  for (const patch of patches) assert.deepEqual(['soul', 'skills', 'wikiReadEnabled'].filter(field => field in patch), [])
  assert.equal(await page.evaluate(() => window.testApiState.roles.director.customApiKey), 'fake-manual'); passed++
  await page.evaluate(() => {
    window.testApiState.choices.find(item => item.vendorKey === 'B').available = false
    window.dispatchEvent(new CustomEvent('oxlyc-model-catalog-changed'))
  })
  await page.getByText(/指定的通用 API 已不可用/).first().waitFor(); passed++
  assert.deepEqual(errors, []); passed++
  await page.screenshot({ path: path.join(artifact, 'settings.png'), fullPage: true })
  console.log(JSON.stringify({ passed, artifact, modelCalls: 0 }))
} finally {
  await browser?.close()
  await new Promise(resolve => server.close(resolve))
}
