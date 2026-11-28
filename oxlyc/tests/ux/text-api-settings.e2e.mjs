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
const bundle = await build({ absWorkingDir: root, entryPoints: ['tests/fixtures/text-api-settings-ui.tsx'], bundle: true, write: false, outdir: artifact, format: 'esm', target: 'es2022', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' } })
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
  await page.getByText('已保存，后续任务使用此通用 API。', { exact: true }).waitFor()
  await page.getByText(/当前通用 API：平台 B/).waitFor(); passed++
  await select('角色对话 API', '选择已接入的文本 API')
  await select('选择已接入的文本模型', '平台 C · 文本模型', 1)
  await page.getByRole('button', { name: '保存角色设置', exact: true }).click()
  await page.waitForFunction(() => window.testApiState.roles.director.catalogVendorKey === 'C'); passed++
  await select('选择角色', '灯光师')
  await page.getByText(/当前通用 API：平台 B/).waitFor(); passed++
  await select('选择角色', '导演')
  await page.getByRole('button', { name: '选择已接入的文本模型', exact: true }).nth(1).waitFor()
  assert.match(await page.getByRole('button', { name: '选择已接入的文本模型', exact: true }).nth(1).innerText(), /平台 C/); passed++
  await select('角色对话 API', '使用自定义 API')
  assert.equal(await page.getByPlaceholder('API Key', { exact: true }).inputValue(), 'fake-manual'); passed++
  await page.getByPlaceholder('模型名称，例如 gpt-4o', { exact: true }).fill('edited-model')
  await page.getByRole('button', { name: '保存角色设置', exact: true }).click()
  await page.waitForFunction(() => window.testApiState.roles.director.customApiModel === 'edited-model'); passed++
  await select('角色对话 API', '使用通用 API')
  await page.getByRole('button', { name: '保存角色设置', exact: true }).click()
  await page.waitForFunction(() => window.testApiState.roles.director.apiMode === 'general'); passed++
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
