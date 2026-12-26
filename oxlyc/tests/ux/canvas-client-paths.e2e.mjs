import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/settings-performance.fixture.tsx', 'canvas-client-paths', async (page, { base }) => {
  const button = (selector, name) => selector.getByRole('button', { name, exact: true })
  const pick = name => page.getByRole('tab', { name, exact: true }).click()
  const panel = page.locator('[data-canvas-agent-panel]')
  const state = name => panel.locator('[data-state="' + name + '"]').first().waitFor()
  const custom = 'F:/创意 工具/完全自定义/豆包/Doubao.exe'
  await page.goto(base + '/?ai=1&theme=dark')
  await state('installed')
  await page.evaluate(custom => {
    const api = window.oxlycDesktop.nativeCanvas
    const fixture = window.canvasAgentFixture
    fixture.calls = []
    const saved = { workbuddy: 'E:/已迁移/codebuddy.exe' }
    const detected = {}
    api.connectionStatus = async (agent, verify) => {
      fixture.calls.push({ action: 'status', agent, verify })
      return { installed: !!detected[agent], authState: 'unknown', message: '', resolvedPath: detected[agent], configuredPath: saved[agent] }
    }
    api.clientPath = async (agent, action) => {
      fixture.calls.push({ action, agent })
      if (action === 'choose') {
        if (fixture.cancel) return { configured: '', resolved: '', cancelled: true }
        if (fixture.invalid) throw new Error("Error invoking remote method 'oxlyc:native-canvas:client-path': Error: 请选择豆包桌面程序")
        saved[agent] = detected[agent] = custom
      }
      if (action === 'auto') {
        delete saved[agent]
        detected[agent] = 'D:/自动检测/Doubao.exe'
      }
      return { configured: saved[agent] || '', resolved: detected[agent] || '' }
    }
  }, custom)

  for (const name of ['豆包官方 CLI', 'TRAE CN', 'TRAE', 'ZCode', 'Qoder', 'WorkBuddy', '豆包']) {
    await pick(name)
    await state('notInstalled')
    await button(panel, '重新检测').waitFor()
    await button(panel, '选择程序').waitFor()
    assert.equal(await button(panel, '验证连接').count(), 0)
    if (name === 'WorkBuddy') await button(panel, '恢复自动检测').waitFor()
  }
  assert.equal(await page.evaluate(() => window.canvasAgentFixture.calls.some(c => c.action === 'choose')), false)
  assert.equal(await panel.getByRole('link', { name: '官网下载' }).getAttribute('href'), 'https://www.doubao.com/download')
  await button(panel, '重新检测').click()
  await panel.getByText(/请在安装目录中选择 Doubao.exe/).waitFor()
  await page.evaluate(() => { window.canvasAgentFixture.invalid = true })
  await button(panel, '选择程序').click()
  await panel.getByText('请选择豆包桌面程序', { exact: true }).waitFor()
  await page.evaluate(() => { window.canvasAgentFixture.invalid = false })
  await button(panel, '选择程序').click()
  await state('installed')
  await button(panel, '验证连接').waitFor()
  await panel.getByText('安装位置', { exact: true }).click()
  await panel.getByText(custom, { exact: true }).waitFor()
  await page.evaluate(() => { window.canvasAgentFixture.cancel = true })
  await button(panel, '更换程序').click()
  await panel.getByText(custom, { exact: true }).waitFor()
  await button(panel, '恢复自动检测').click()
  await panel.getByText('D:/自动检测/Doubao.exe', { exact: true }).waitFor()
  assert.equal(await button(panel, '恢复自动检测').count(), 0)
  const calls = await page.evaluate(() => window.canvasAgentFixture.calls)
  assert.deepEqual(calls.filter(call => call.verify || call.action === 'login'), [])
  assert.deepEqual(calls.filter(c => c.agent === 'doubao' && c.action !== 'status').map(c => c.action), ['refresh', 'choose', 'choose', 'choose', 'auto'])

  // The legacy text-API card must still be reachable when Doubao cannot be found.
  await page.goto(base + '/?models=1&retired=1&showcase=1&theme=light')
  const advanced = page.locator('[data-native-text-compatibility]')
  await advanced.locator('summary').click()
  await page.evaluate(custom => {
    const bridge = window.oxlycDesktop
    window.doubaoReads = 0
    bridge.doubaoAgent = { status: async () => {
      window.doubaoReads++
      return { installed: false, loggedIn: false, enabled: false, running: false, models: [], model: '', resolvedPath: '', executablePath: '' }
    } }
    bridge.nativeCanvas.clientPath = async () => {
      window.dispatchEvent(new Event('focus'))
      return { configured: custom, resolved: custom }
    }
  }, custom)
  const toggle = advanced.getByRole('switch', { name: '启用旧版账号接入兼容模式' })
  await page.locator('label[for="' + await toggle.getAttribute('id') + '"]').click()
  const legacy = page.locator('[data-legacy-native-accounts]')
  await legacy.getByRole('tab', { name: '豆包', exact: true }).click()
  await button(legacy, '选择程序').click()
  await button(legacy, '打开豆包并连接').waitFor()
  assert.equal(await page.evaluate(() => window.doubaoReads), 1)
  await legacy.locator('button[aria-expanded][aria-controls]').first().click()
  await legacy.getByText(custom, { exact: true }).waitFor()
  await button(legacy, '恢复自动检测').waitFor()
  console.log('Windows path controls passed for seven clients and the legacy Doubao card, with no real account or generation calls')
})

await withProductionFixture('tests/ux/canvas-native-assistant.fixture.tsx', 'canvas-chat-client-paths', async (page, { base }) => {
  await page.goto(base)
  await page.getByText('Hermes 保存的原对话', { exact: true }).waitFor()
  await page.evaluate(() => {
    nativeCanvasAudit.installed = false
    nativeCanvasAudit.loggedIn = false
    window.oxlycDesktop.platform = 'win32'
    let path = ''
    window.oxlycDesktop.nativeCanvas.clientPath = async (agent, action) => {
      if (agent !== 'trae' || !['status', 'choose'].includes(action)) throw new Error('Unexpected path operation')
      if (action === 'choose') path = path ? 'F:/TRAE/traecli.exe' : 'E:/Tools/traex.exe'
      nativeCanvasAudit.installed = true
      return { configured: path, resolved: path }
    }
  })
  const select = page.getByRole('button', { name: '选择本机智能体', exact: true })
  await select.click()
  await select.click()
  await page.getByRole('dialog', { name: '选择本机智能体' }).getByRole('button', { name: 'TRAE', exact: true }).click()
  await page.getByText('未检测到本机 TRAE', { exact: true }).waitFor()
  const setup = page.locator('[data-client-setup="trae"]')
  const queries = () => page.evaluate(() => nativeCanvasAudit.modelQueries.filter(id => id === 'trae').length)
  const initial = await queries()
  await setup.getByRole('button', { name: '选择程序' }).click()
  await page.getByText('请先登录本机 TRAE', { exact: true }).waitFor()
  await setup.getByRole('button', { name: '验证连接' }).waitFor()
  assert.equal(await queries(), initial)
  assert.equal(await page.getByRole('button', { name: '发送', exact: true }).isDisabled(), true)
  await page.evaluate(() => { nativeCanvasAudit.loggedIn = true })
  await setup.getByRole('button', { name: '验证连接' }).click()
  await setup.getByRole('button', { name: '验证连接' }).waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: '智能体连接设置' }).click()
  const menu = page.getByRole('dialog', { name: '智能体连接设置' })
  await menu.getByText('本机 TRAE 已连接').waitFor()
  await menu.getByText('安装位置', { exact: true }).click()
  await menu.getByText('E:/Tools/traex.exe').waitFor()
  const verified = await queries()
  await menu.getByRole('button', { name: '更换程序' }).click()
  await menu.getByText('F:/TRAE/traecli.exe').waitFor()
  await menu.getByText('请先登录本机 TRAE').waitFor()
  assert.equal(await queries(), verified)
  assert.equal(await page.getByRole('button', { name: '发送', exact: true }).isDisabled(), true)
  await menu.getByRole('button', { name: '关闭连接设置' }).click()
  await page.evaluate(() => {
    window.oxlycDesktop.nativeCanvas.clientPath = async (_agent, action) => {
      if (action === 'status') return { configured: '', resolved: 'D:/Apps/Doubao.exe' }
      window.dispatchEvent(new Event('blur'))
      window.dispatchEvent(new Event('focus'))
      return { configured: 'F:/豆包/Doubao.exe', resolved: 'F:/豆包/Doubao.exe' }
    }
  })
  await select.click()
  await page.getByRole('dialog', { name: '选择本机智能体' }).getByRole('button', { name: '豆包', exact: true }).click()
  await page.getByRole('combobox', { name: '本机对话模型' }).waitFor()
  await page.getByRole('button', { name: '智能体连接设置' }).click()
  await menu.getByText('安装位置', { exact: true }).click()
  await menu.getByText('D:/Apps/Doubao.exe').waitFor()
  const before = await page.evaluate(() => nativeCanvasAudit.modelQueries.length)
  await menu.getByRole('button', { name: '更换程序' }).click()
  await menu.getByText('豆包本机连接尚未就绪').waitFor()
  assert.equal(await page.evaluate(() => nativeCanvasAudit.modelQueries.length), before)
  assert.equal(await page.evaluate(() => nativeCanvasAudit.requests.length), 0)
  console.log('Missing client can be selected in chat without verification or generation')
})
