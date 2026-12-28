// node tests/ux/mcp-policy.e2e.mjs
// Real renderer with an in-memory desktop bridge. Never launches an MCP client.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import { chromium } from 'playwright'

const root = fileURLToPath(new URL('../../', import.meta.url))
const temp = path.join(root, '.tmp')
await mkdir(temp, { recursive: true })
const output = await mkdtemp(path.join(temp, 'mcp-policy-'))
const server = await createServer({
  root, configFile: false, envFile: false, appType: 'custom', cacheDir: path.join(output, 'vite'),
  plugins: [react()],
  server: { host: '127.0.0.1', port: 0, hmr: false, watch: null },
  optimizeDeps: {
    entries: ['src/ui/onboarding/ConnectAssistantCard.tsx'],
    include: ['react', 'react-dom', 'react-dom/client', 'react-i18next', 'i18next', '@mantine/core',
      '@mantine/notifications', '@tabler/icons-react', 'clsx', 'tailwind-merge'],
  },
})

server.middlewares.use('/__policy', async (_req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  res.end(await server.transformIndexHtml('/__policy', `<!doctype html>
    <html><head><meta charset="utf-8"><link rel="stylesheet" href="/tailwind.generated.css">
      <style>
        body{padding:16px;background:var(--oxlyc-paper);color:var(--oxlyc-ink);font-family:var(--oxlyc-font-sans)}
        /* The app clips the document. SettingsFrame supplies the scrolling panel. */
        main{max-height:calc(100dvh - 32px);overflow-y:auto}
      </style>
    </head><body><main></main><script type="module">
    import React from 'react'
    import { createRoot } from 'react-dom/client'
    import { MantineProvider } from '@mantine/core'
    import { buildOxlycTheme } from '/src/theme/oxlycTheme'
    import i18n from 'i18next'
    import { initReactI18next } from 'react-i18next'
    import { zhOnboardingProviders, enOnboardingProviders } from '/src/i18n/locales/onboardingProviders'
    import { ConnectAssistantCard } from '/src/ui/onboarding/ConnectAssistantCard'
    import { ModelCardPresentation } from '/src/ui/onboarding/modelCardPresentation'
    const resources = {
      'zh-CN': { translation: { onboardingProviders: zhOnboardingProviders } },
      en: { translation: { onboardingProviders: enOnboardingProviders } },
    }
    await i18n.use(initReactI18next).init({ lng: 'zh-CN', resources })
    const client = key => ({
      installed: false, policy: { readOnly: false, canvasProfile: false }, snippet: key + '-legacy',
      snippets: Object.fromEntries(['standard','canvas','readOnly','readOnlyCanvas'].map(mode => [mode, key + '-' + mode])),
    })
    const clients = { claude: client('claude'), codex: client('codex'), cursor: client('cursor') }
    const probe = window.probe = { copies: [], installs: [], language: lng => i18n.changeLanguage(lng) }
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async value => {
        if (probe.rejectCopy) throw new Error('Clipboard unavailable')
        probe.copies.push(value)
      } },
    })
    const capability = {
      mcpInfo: () => structuredClone({ clients, tokenReady: true }),
      installMcp(key, policy) {
        probe.installs.push({ key, policy })
        clients[key].installed = true
        if (policy) clients[key].policy = policy
        return { ok: true, client: key }
      },
      async verifyMcp(key) {
        const { readOnly, canvasProfile } = clients[key].policy
        const toolCount = readOnly ? (canvasProfile ? 5 : 7) : (canvasProfile ? 16 : 23)
        return { ok: true, reason: 'ok', toolCount }
      },
    }
    window.oxlycDesktop = { capability }
    function Fixture() {
      const [info, update] = React.useState(capability.mcpInfo)
      return React.createElement(ConnectAssistantCard, { info, onChanged: () => update(capability.mcpInfo()) })
    }
    const theme = buildOxlycTheme()
    createRoot(document.querySelector('main')).render(React.createElement(
      MantineProvider, { theme, forceColorScheme: 'dark' },
      React.createElement(ModelCardPresentation.Provider, { value: 'detail' }, React.createElement(Fixture))
    ))
  </script></body></html>`))
})

let browser
try {
  await server.listen()
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port
  const edge = process.platform === 'win32' && [process.env['ProgramFiles(x86)'], process.env.ProgramFiles]
    .some(dir => dir && existsSync(path.join(dir, 'Microsoft', 'Edge', 'Application', 'msedge.exe')))
  browser = await chromium.launch({
    headless: true, ...(edge ? { channel: 'msedge' } : {}),
    env: { ...process.env, HOME: output, USERPROFILE: output, APPDATA: output, LOCALAPPDATA: output,
      TEMP: output, TMP: output, TMPDIR: output },
  })
  const page = await browser.newPage({ viewport: { width: 420, height: 760 }, serviceWorkers: 'block' })
  const errors = []
  page.on('pageerror', error => { errors.push(error.message); console.error(error) })
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
  await page.goto(origin + '/__policy', { timeout: 60000 })
  page.setDefaultTimeout(10000)
  const card = page.locator('main')
  const button = name => card.getByRole('button', { name, exact: true })
  const read = card.getByRole('radio', { name: '只查看', exact: true })
  const full = card.getByRole('radio', { name: '完整操作', exact: true })
  const canvas = card.getByRole('checkbox', { name: '只列出常用画布工具', exact: true })
  const choose = async label => {
    await card.getByText(label, { exact: true }).click()
    await card.locator('summary').click()
  }
  const calls = () => page.evaluate(() => ({ installs: window.probe.installs, copies: window.probe.copies }))
  const expectMode = async (readOnly, canvasProfile) => {
    assert.equal(await read.isChecked(), readOnly)
    assert.equal(await canvas.isChecked(), canvasProfile)
  }
  await card.locator('summary').click({ timeout: 60000 })
  await expectMode(false, false)
  await choose('Claude Code')
  await expectMode(false, false)
  await page.evaluate(() => { window.probe.rejectCopy = true })
  await button('复制配置').click()
  await card.getByText(/复制失败/).waitFor()
  await page.evaluate(() => { window.probe.rejectCopy = false })
  await read.click()
  assert.equal(await card.getByText(/复制失败/).count(), 0)
  await canvas.check()
  assert.deepEqual(await calls(), { installs: [], copies: [] })
  await button('复制配置').click()
  assert.deepEqual(await calls(), { installs: [], copies: ['claude-readOnlyCanvas'] })
  await choose('Codex')
  await expectMode(false, false)
  await canvas.check()
  await button('复制配置').click()
  assert.deepEqual(await calls(), { installs: [], copies: ['claude-readOnlyCanvas', 'codex-canvas'] })
  await read.click()
  await button('一键接入 Codex').click()
  await card.getByText(/5 个工具可用/).waitFor()
  await expectMode(true, true)
  const combined = { key: 'codex', policy: { readOnly: true, canvasProfile: true } }
  assert.deepEqual((await calls()).installs, [combined])
  const example = card.getByText(/^“.*”$/)
  const readExample = await example.innerText()
  assert.match(readExample, /检查.*画布/)
  assert.doesNotMatch(readExample, /新建项目|生成出来|onboardingProviders/)
  await card.screenshot({ path: path.join(output, 'read-only.png') })

  // Switching clients drops an unsaved draft and leaves the installed policy intact.
  await full.click()
  await button('保存设置').waitFor()
  await card.getByText(/重启 Codex/).waitFor()
  assert.equal(await example.innerText(), readExample)
  await card.screenshot({ path: path.join(output, 'pending-save.png') })
  await choose('Cursor')
  await expectMode(false, false)
  await choose('Codex')
  await expectMode(true, true)
  await canvas.uncheck()
  assert.deepEqual((await calls()).installs, [combined])
  await button('保存设置').click()
  await card.getByText(/7 个工具可用/).waitFor()
  await expectMode(true, false)
  assert.deepEqual((await calls()).installs, [combined, { key: 'codex', policy: { readOnly: true, canvasProfile: false } }])
  assert.equal(await button('保存设置').count(), 0)
  // Use the same non-destructive test even for write-enabled connections.
  await choose('Cursor')
  await expectMode(false, false)
  await button('一键接入 Cursor').click()
  await card.getByText(/23 个工具可用/).waitFor()
  assert.equal(await example.innerText(), readExample)
  await read.click()
  assert.equal(await example.innerText(), readExample)
  await choose('Codex')
  await expectMode(true, false)
  assert.equal((await calls()).installs.length, 3)
  await page.evaluate(() => window.probe.language('en'))
  await card.getByRole('radio', { name: 'View only', exact: true }).waitFor()
  assert.doesNotMatch(await card.innerText(), /onboardingProviders\./)
  assert.ok(await card.evaluate(el => el.scrollWidth <= el.clientWidth))
  await card.screenshot({ path: path.join(output, 'read-only-en.png') })
  assert.deepEqual(errors, [])
  console.log('PASS MCP settings, clipboard, per-client isolation, explicit save and restart guidance', output)
} finally {
  await browser?.close()
  await server.close()
}
