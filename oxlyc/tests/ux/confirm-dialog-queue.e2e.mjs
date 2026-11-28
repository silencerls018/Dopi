import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { createRequire } from 'node:module'
import { chromium } from 'playwright'

const require = createRequire(import.meta.url)
const { build } = createRequire(require.resolve('vite/package.json'))('esbuild')
const output = path.resolve('.artifacts/confirm-dialog-queue')
fs.mkdirSync(output, { recursive: true })
const modes = ['development', 'production']
for (const mode of modes) {
  await build({ entryPoints: ['tests/ux/confirm-dialog-queue.fixture.tsx'], outfile: path.join(output, `${mode}.js`),
    bundle: true, format: 'esm', minify: mode === 'production',
    define: { 'process.env.NODE_ENV': JSON.stringify(mode), 'import.meta.env': JSON.stringify({ MODE: mode, DEV: mode === 'development', PROD: mode === 'production' }) },
    loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.png': 'dataurl', '.svg': 'dataurl' },
  })
}
const server = http.createServer((req, res) => {
  const file = req.url.slice(1)
  if (modes.some(mode => file === `${mode}.js` || file === `${mode}.css`)) {
    res.setHeader('content-type', file.endsWith('.js') ? 'text/javascript' : 'text/css')
    res.end(fs.readFileSync(path.join(output, file)))
    return
  }
  const mode = req.url === '/production' ? 'production' : 'development'
  res.end(`<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/${mode}.css"></head><body><div id="root"></div><script type="module" src="/${mode}.js"></script></body></html>`)
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
let browser
const results = []
try {
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome', headless: true })
  for (const mode of modes) {
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(`http://127.0.0.1:${server.address().port}/${mode}`)
    for (let round = 0; round < 2; round++) {
      if (round) await page.evaluate(() => window.dialogQueueAudit.queue())
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('heading', { name: 'First', exact: true }).waitFor()
      await dialog.getByRole('button', { name: 'Accept', exact: true }).click()
      await dialog.getByRole('heading', { name: 'Second', exact: true }).waitFor()
      await dialog.getByRole('textbox').fill('edited')
      await dialog.getByRole('button', { name: 'Save', exact: true }).click()
      await dialog.getByRole('heading', { name: 'Third', exact: true }).waitFor()
      await dialog.getByRole('button', { name: 'Done', exact: true }).click()
      await dialog.waitFor({ state: 'hidden' })
    }
    await page.evaluate(() => window.dialogQueueAudit.cancel())
    await page.getByRole('dialog').getByRole('heading', { name: 'Cancel me', exact: true }).waitFor()
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    const expectedRound = [{ title: 'First', value: true }, { title: 'Second', value: 'edited' }, { title: 'Third' }]
    const actual = await page.evaluate(() => window.dialogQueueAudit.results)
    assert.deepEqual(JSON.parse(JSON.stringify(actual)), [...expectedRound, ...expectedRound, { title: 'Cancel me', value: false }])
    for (const theme of ['dark', 'light']) {
      await page.evaluate(theme => { document.documentElement.setAttribute('data-mantine-color-scheme', theme) }, theme)
      await page.evaluate(() => window.dialogQueueAudit.preview())
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('heading', { name: '关闭 oxlyc？', exact: true }).waitFor()
      assert.equal(await dialog.locator('.dot-matrix-icon').count(), 2)
      await page.waitForFunction(() => document.activeElement?.hasAttribute('data-confirm-dialog-cancel'))
      await dialog.screenshot({ path: path.join(output, `${mode}-${theme}-close.png`) })
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
    }
    await page.evaluate(() => window.dialogQueueAudit.danger())
    await page.locator('.oxlyc-confirm[data-tone="danger"]').waitFor()
    await page.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click()
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    await page.evaluate(() => window.dialogQueueAudit.prompt())
    const input = page.getByRole('textbox', { name: '任务名称' })
    await input.fill('中文任务')
    await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true })
    assert.equal(await page.getByRole('dialog').count(), 1, 'IME confirmation must not submit the dialog')
    await input.press('Enter')
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    assert.deepEqual(await page.evaluate(() => window.dialogQueueAudit.results.at(-1)), { title: 'IME', value: '中文任务' })
    await page.setViewportSize({ width: 360, height: 640 })
    await page.evaluate(() => window.dialogQueueAudit.preview())
    await page.getByRole('dialog').waitFor()
    const bounds = await page.getByRole('dialog').boundingBox()
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 360, 'dialog must fit a narrow viewport')
    assert.equal(await page.getByRole('dialog').evaluate(el => el.scrollWidth <= el.clientWidth), true)
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    await page.evaluate(() => window.dialogQueueAudit.notice())
    await page.getByRole('button', { name: '查看任务', exact: true }).click()
    await page.getByText('生成完成：3 个成功，1 个失败。', { exact: true }).waitFor({ state: 'hidden' })
    assert.deepEqual(await page.evaluate(() => window.dialogQueueAudit.results.at(-1)), { title: 'Notice action', value: true })
    // The asset library calls showModal(), which makes ordinary body portals inert.
    await page.evaluate(() => {
      const library = document.createElement('dialog')
      library.id = 'asset-library'
      const button = document.createElement('button')
      button.textContent = '资产详情'
      library.appendChild(button)
      document.body.appendChild(library)
      library.showModal()
      window.dialogQueueAudit.preview()
    })
    const closeRequest = page.getByRole('dialog', { name: '关闭 oxlyc？' })
    await closeRequest.locator('[data-confirm-dialog-cancel]').click({ trial: true })
    await page.keyboard.press('Escape')
    await closeRequest.waitFor({ state: 'hidden' })
    assert.equal(await page.locator('#asset-library').evaluate(el => el.matches(':modal')), true)
    assert.deepEqual(await page.evaluate(() => window.dialogQueueAudit.results.at(-1)), { title: 'Close preview', value: false })
    await page.evaluate(() => window.dialogQueueAudit.preview())
    await closeRequest.locator('[data-confirm-dialog-confirm]').click()
    assert.deepEqual(await page.evaluate(() => window.dialogQueueAudit.results.at(-1)), { title: 'Close preview', value: true })
    assert.deepEqual(errors, [])
    results.push({ mode, passed: true, requests: actual.length, errors })
    await page.close()
    console.log(`PASS ${mode}: FIFO, cancel focus, ESC, IME/Enter, light/dark, narrow viewport, actionable task notice`)
  }
  fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify(results, null, 2))
} finally {
  if (browser) await browser.close()
  await new Promise(resolve => server.close(resolve))
}
