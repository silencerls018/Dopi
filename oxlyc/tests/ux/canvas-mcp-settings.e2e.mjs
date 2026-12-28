import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/settings-performance.fixture.tsx', 'canvas-mcp-settings', async (page, { base, output }) => {
  const panel = page.locator('[data-settings-panel="mcp"]')
  const action = name => panel.getByRole('button', { name, exact: true })
  const choose = name => panel.locator('[data-mcp-client="' + name + '"]').click()
  const read = panel.getByRole('radio', { name: '只查看', exact: true })
  const full = panel.getByRole('radio', { name: '完整操作', exact: true })
  const slim = panel.getByRole('checkbox', { name: '只列出常用画布工具', exact: true })
  const state = () => page.evaluate(() => window.mcpAudit)
  const capture = async name => {
    await page.waitForTimeout(220)
    await page.screenshot({ path: path.join(output, name + '.png') })
    assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  }
  async function open(theme, width, height) {
    await page.setViewportSize({ width, height })
    await page.goto(base + '?theme=' + theme)
    await page.getByRole('dialog').waitFor()
    await page.evaluate(() => {
      const audit = window.mcpAudit = { writes: [], copies: [], verified: [], offline: false, deny: false }
      const server = { command: 'C:/Program Files/示例用户/Dopi.exe', args: [], env: { OXLYC_MCP_STDIO: '1' } }
      function record(id) {
        const snippets = {}
        for (const [variant, readOnly, compact] of [['standard', false, false], ['canvas', false, true], ['readOnly', true, false], ['readOnlyCanvas', true, true]]) {
          const env = { ...server.env, ...(readOnly && { DOPI_MCP_READ_ONLY: '1' }), ...(compact && { DOPI_MCP_PROFILE: 'canvas' }) }
          snippets[variant] = id === 'codex' ? '[mcp_servers.oxlyc]\n' + JSON.stringify(env)
            : JSON.stringify({ mcpServers: { oxlyc: { ...server, env } } }, null, 2)
        }
        return { installed: false, configPath: 'C:/User/' + id, snippets, policy: { readOnly: false, canvasProfile: false } }
      }
      const clients = { codex: record('codex'), claude: record('claude'), cursor: record('cursor') }
      Object.assign(window.oxlycDesktop.capability, {
        mcpInfoAsync: async () => {
          if (audit.offline) throw new Error('Read error')
          clients.cursor.configIssue = audit.unreadable ? 'unreadable' : undefined
          return structuredClone({ tokenReady: true, server, clients })
        },
        installMcp(key, policy) {
          audit.writes.push({ key, policy: policy ?? clients[key].policy })
          clients[key].installed = true
          if (policy) clients[key].policy = policy
          return { ok: true }
        },
        uninstallMcp(key) {
          audit.writes.push({ key, remove: true })
          clients[key].installed = false
          return { ok: true }
        },
        verifyMcp: async key => {
          audit.verified.push(key)
          if (audit.failure) return { ok: false, reason: audit.failure, stale: audit.failure === 'command-missing' }
          return { ok: true, toolCount: 8 }
        },
        verifyMcpTemplate: async policy => {
          audit.verified.push(policy)
          if (audit.defer) await new Promise(done => { window.releaseMcp = done })
          return { ok: true, toolCount: 6 }
        },
      })
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
        writeText: async text => { if (audit.deny) throw new Error('denied'); audit.copies.push(text) },
      } })
    })
    await page.getByRole('tab', { name: '画布 MCP' }).click()
    await action('新手指南').waitFor()
    assert.equal(await panel.getByRole('checkbox').count(), 0)
    assert.equal(await panel.getByRole('radio').count(), 0)
    await panel.getByText(/仅连接可信助手/).waitFor()
    assert.deepEqual((await state()).writes, [])
    assert.deepEqual((await state()).verified, [])
  }
  page.setDefaultTimeout(10000)
  await open('dark', 1280, 900)
  await capture('desktop-dark')
  await choose('workbuddy')
  await action('新手指南').click()
  await page.getByRole('dialog', { name: /第一次连接 WorkBuddy/ }).waitFor()
  await page.waitForTimeout(300)
  await capture('intro-dark')
  await page.getByRole('dialog', { name: /第一次连接 WorkBuddy/ }).getByRole('button', { name: '复制测试语句' }).click()
  assert.match((await state()).copies.at(-1), /不要修改或生成/)
  await page.keyboard.press('Escape')
  await page.getByRole('dialog', { name: /第一次连接 WorkBuddy/ }).waitFor({ state: 'hidden' })
  await action('复制配置').click()
  let audit = await state()
  const entry = JSON.parse(audit.copies.at(-1)).mcpServers.oxlyc
  assert.deepEqual(entry.env, { OXLYC_MCP_STDIO: '1' })
  assert.match(entry.command, /示例用户/)
  await action('检测本机服务').click()
  await panel.getByText(/6 个工具可用/).waitFor()
  assert.deepEqual((await state()).verified, [{ readOnly: false, canvasProfile: false }])
  await panel.locator('summary').click()
  assert.ok(await full.isChecked() && !await slim.isChecked())
  await action('复制单项 JSON').click()
  assert.deepEqual(JSON.parse((await state()).copies.at(-1)), entry)
  await action('复制测试语句').click()
  assert.match((await state()).copies.at(-1), /不要修改或生成/)
  await choose('qoder')
  await panel.locator('summary').click()
  await read.click()
  await slim.check()
  await action('复制配置').click()
  assert.deepEqual(JSON.parse((await state()).copies.at(-1)).mcpServers.oxlyc.env,
    { OXLYC_MCP_STDIO: '1', DOPI_MCP_READ_ONLY: '1', DOPI_MCP_PROFILE: 'canvas' })
  await choose('other')
  await page.evaluate(() => { window.mcpAudit.defer = true })
  await action('检测本机服务').click()
  await page.waitForFunction(() => typeof window.releaseMcp === 'function')
  await choose('claude')
  await page.evaluate(() => window.releaseMcp())
  assert.equal(await panel.getByText(/6 个工具可用/).count(), 0)
  await panel.getByText(/仅连接可信助手/).waitFor()
  assert.deepEqual((await state()).writes, [])
  await action('一键接入 Claude Code').click()
  await panel.getByText(/8 个工具可用/).waitFor()
  assert.deepEqual((await state()).writes, [{ key: 'claude', policy: { readOnly: false, canvasProfile: false } }])
  await action('复制配置').click()
  assert.deepEqual(JSON.parse((await state()).copies.at(-1)).mcpServers.oxlyc, entry)
  await page.evaluate(() => { window.mcpAudit.failure = 'timeout' })
  await action('验证配置').click()
  await panel.getByText(/本机服务启动超时/).waitFor()
  assert.equal(await action('重新接入 Claude Code').count(), 0)
  await page.evaluate(() => { window.mcpAudit.failure = 'command-missing' })
  await action('验证配置').click()
  await action('重新接入 Claude Code').waitFor()
  await page.evaluate(() => { window.mcpAudit.failure = null })
  await action('验证配置').click()
  await panel.getByText(/8 个工具可用/).waitFor()
  assert.equal(await action('重新接入 Claude Code').count(), 0)
  await action('撤销接入').click()
  await action('取消').click()
  assert.equal((await state()).writes.length, 1)
  await action('撤销接入').click()
  await action('确认移除').click()
  await action('一键接入 Claude Code').waitFor()
  assert.deepEqual((await state()).writes.at(-1), { key: 'claude', remove: true })
  await page.evaluate(() => { window.mcpAudit.offline = true })
  await page.getByRole('tab', { name: '文件与保存' }).click()
  await page.getByRole('tab', { name: '画布 MCP' }).click()
  await action('重新读取').waitFor()
  await page.evaluate(() => { window.mcpAudit.offline = false; window.mcpAudit.unreadable = true })
  await action('重新读取').click()
  await action('新手指南').waitFor()
  await choose('cursor')
  await panel.getByText(/无法读取 Cursor/).waitFor()
  assert.equal(await action('一键接入 Cursor').count(), 0)
  assert.equal(await action('复制配置').count(), 0)
  await page.evaluate(() => { window.mcpAudit.unreadable = false })
  await action('重新读取').click()
  await action('一键接入 Cursor').waitFor()
  await open('light', 1160, 850)
  await choose('workbuddy')
  await capture('workbuddy-light')
  await panel.locator('summary').click()
  await page.setViewportSize({ width: 420, height: 860 })
  await page.waitForTimeout(200)
  await capture('mobile-light')
  await page.evaluate(() => { window.mcpAudit.deny = true })
  await action('复制配置').click()
  await panel.getByRole('alert').waitFor()
  assert.deepEqual(JSON.parse(await panel.locator('textarea').inputValue()).mcpServers.oxlyc, entry)
  assert.deepEqual((await state()).writes, [])
  console.log('PASS settings navigation, six clients, guide, full default, restricted copy, template checks, saved config, revoke, retry and narrow layout')
})
