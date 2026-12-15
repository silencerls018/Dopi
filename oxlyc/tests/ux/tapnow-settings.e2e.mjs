/* global window, document */
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/settings-performance.fixture.tsx', 'tapnow-settings', async (page, { base, output }) => {
  page.setDefaultTimeout(10000)
  await page.setViewportSize({ width: 1100, height: 620 })
  await page.goto(base + '/?libtv=1&theme=dark')
  const tab = page.getByRole('tab', { name: 'TapNow', exact: true })
  const panel = page.locator('[data-settings-section="tapnow"]')
  const button = name => panel.getByRole('button', { name, exact: true })
  const label = name => panel.getByText(name, { exact: true })
  const installCatalog = (name, baseUrlHint) => page.evaluate(({ name, baseUrlHint }) => {
    const catalog = window.oxlycDesktop.modelCatalog
    const originalSnapshot = catalog.settingsSnapshot
    catalog.settingsSnapshot = async () => {
      const snapshot = await originalSnapshot()
      return {
        ...snapshot,
        vendors: [...snapshot.vendors, { key: 'tapnow', name, hasApiKey: true, enabled: true, baseUrlHint }],
        models: [...snapshot.models, { vendorKey: 'tapnow', modelKey: 'icon', labelZh: '试用模型', kind: 'image', enabled: true }],
      }
    }
  }, { name, baseUrlHint })
  await tab.waitFor()
  await installCatalog('TapNow', 'local://tapnow')
  await page.evaluate(() => {
    const idle = { connected: false, pending: false, site: 'media' }
    const fixture = { calls: [], current: idle, modelRefreshes: 0 }
    window.tapnowFixture = fixture
    window.addEventListener('oxlyc-models-refresh', () => fixture.modelRefreshes++)
    window.oxlycDesktop.tapnow = {
      status: async () => { fixture.calls.push('status'); return fixture.current },
      login: async site => {
        fixture.calls.push('login:' + site)
        if (fixture.loginError) return { ...idle, error: '连接超时，请检查所选站点。' }
        fixture.current = { ...idle, pending: true, site }
        return new Promise(resolve => {
          fixture.finish = () => resolve(fixture.current = { connected: true, site, pending: false, modelCount: 7, balance: '42 Tapies' })
          fixture.late = () => resolve({ connected: true, site, pending: false, balance: '99 Tapies' })
        })
      },
      cancel: async () => { fixture.calls.push('cancel'); return fixture.current = idle },
      refresh: async () => {
        fixture.calls.push('refresh')
        if (fixture.throw) throw new Error('private IPC message')
        if (fixture.fail) return { ...fixture.current, error: '服务暂时不可用' }
        return fixture.current = { ...fixture.current, balance: '0 Tapies', modelCount: 0 }
      },
      disconnect: async () => { fixture.calls.push('disconnect'); return fixture.current = idle },
    }
  })
  await tab.click()
  await label('未连接').waitFor()
  assert.deepEqual(await page.evaluate(() => window.tapnowFixture.calls), ['status'])
  assert.ok(await tab.locator('img').evaluate(img => img.complete && img.naturalWidth > 0))
  const site = panel.getByRole('combobox', { name: '登录站点' })
  assert.deepEqual(await site.locator('option').allTextContents(), ['app.tapnow.media / app.tapnow.tv', 'app.tapnow.ai'])
  // Opening the account on a short screen should reveal the sign-in action without manual scrolling.
  await page.waitForFunction(() => {
    const button = document.querySelector('[data-settings-section="tapnow"] button')
    const box = button?.closest('[data-settings-panel]')?.getBoundingClientRect()
    return button && box && button.getBoundingClientRect().bottom <= box.bottom
  })
  await page.screenshot({ path: path.join(output, 'tapnow-signin.png') })
  await site.selectOption('ai')
  await button('登录 TapNow').click()
  await label('等待浏览器授权').waitFor()
  assert.equal(await page.evaluate(() => window.tapnowFixture.calls.at(-1)), 'login:ai')
  await button('取消登录').click()
  await label('未连接').waitFor()
  await page.evaluate(() => window.tapnowFixture.late())
  assert.equal(await site.inputValue(), 'ai')
  await page.evaluate(() => { window.tapnowFixture.loginError = true })
  await button('登录 TapNow').click()
  const error = panel.getByRole('alert').filter({ hasText: '连接超时' })
  await error.waitFor()
  assert.ok(await error.evaluate(element => element.getBoundingClientRect().bottom < window.innerHeight))
  assert.equal(await site.inputValue(), 'ai')
  await page.evaluate(() => { window.tapnowFixture.loginError = false })
  await site.selectOption('media')
  await button('登录 TapNow').click()
  await page.evaluate(() => { window.tapnowFixture.current = { site: 'media', connected: true, pending: false, syncing: true, modelCount: 0 } })
  await label('正在同步模型').waitFor()
  assert.equal(await button('取消登录').count(), 0)
  assert.equal(await panel.getByText(/暂未同步到可用模型/).count(), 0)
  await page.getByRole('tab', { name: 'LibTV 账号', exact: true }).click()
  const before = await page.evaluate(() => window.tapnowFixture.modelRefreshes)
  await page.evaluate(() => window.tapnowFixture.finish())
  await page.waitForFunction(count => window.tapnowFixture.modelRefreshes > count, before)
  await tab.click()
  await label('余额 42 Tapies').waitFor()
  await label('已同步 7 个模型').waitFor()
  assert.deepEqual(await page.evaluate(() => window.tapnowFixture.calls.filter(call => call.startsWith('login'))), ['login:ai', 'login:ai', 'login:media'])
  // A sign-in account cannot be deleted from the custom API providers list.
  await page.getByRole('tab', { name: 'API 与模型', exact: true }).click()
  const api = page.locator('[data-settings-section="model-api"]')
  await api.getByText('我的模型平台', { exact: true }).waitFor()
  assert.equal(await api.getByText('TapNow', { exact: true }).count(), 0)
  await page.getByRole('tab', { name: '本机智能体与账号', exact: true }).click()
  await page.evaluate(() => { window.tapnowFixture.fail = true })
  await button('刷新模型和余额').click()
  await panel.getByRole('alert').filter({ hasText: '服务暂时不可用' }).waitFor()
  await page.evaluate(() => { window.tapnowFixture.throw = true })
  await button('刷新模型和余额').click()
  await panel.getByRole('alert').filter({ hasText: '请检查网络' }).waitFor()
  assert.equal((await panel.innerText()).includes('private IPC message'), false)
  await page.evaluate(() => { window.tapnowFixture.fail = false; window.tapnowFixture.throw = false })
  await button('刷新模型和余额').click()
  await label('余额 0 Tapies').waitFor()
  await panel.getByText(/暂未同步到可用模型/).waitFor()
  await page.evaluate(() => window.libtvSettingsFixture.locale('en'))
  await page.setViewportSize({ width: 390, height: 844 })
  await button('Disconnect').scrollIntoViewIfNeeded()
  assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  await page.screenshot({ path: path.join(output, 'tapnow-narrow-en.png') })
  await button('Disconnect').click()
  await panel.getByRole('alert').filter({ hasText: 'Submitted tasks' }).waitFor()
  await button('Stay connected').click()
  assert.equal(await page.evaluate(() => window.tapnowFixture.calls.includes('disconnect')), false)
  await button('Disconnect').click()
  await button('Confirm disconnect').click()
  await button('Sign in to TapNow').waitFor()
  assert.equal(await label('Balance 0 Tapies').count(), 0)
  assert.equal(await page.evaluate(() => window.tapnowFixture.calls.at(-1)), 'disconnect')

  // A recovered in-progress authorization must use its own site without opening another browser.
  await page.getByRole('tab', { name: 'Codex', exact: true }).click()
  await page.evaluate(() => { window.tapnowFixture.current = { site: 'ai', connected: false, pending: true } })
  await tab.click()
  await button('Cancel sign-in').waitFor()
  const pendingCount = await page.evaluate(() => window.tapnowFixture.modelRefreshes)
  await page.evaluate(() => { window.tapnowFixture.current = { site: 'ai', connected: true, pending: false, syncing: true, modelCount: 0 } })
  await label('Syncing models').waitFor()
  assert.equal(await button('Disconnect').isDisabled(), true)
  await page.evaluate(() => { window.tapnowFixture.current = { site: 'ai', connected: true, pending: false, modelCount: 2 } })
  await label('Synced models · 2').waitFor()
  assert.ok(await page.evaluate(() => window.tapnowFixture.modelRefreshes) > pendingCount)
  assert.equal(await page.evaluate(() => window.tapnowFixture.calls.filter(call => call.startsWith('login')).length), 3)
  await page.goto(base + '/?ai=1&theme=light')
  await tab.click()
  await panel.getByRole('alert').filter({ hasText: 'DOPI' }).waitFor()
  assert.equal(await panel.getByRole('button').count(), 0)
  // A user-defined API provider with the same key must remain accessible.
  await installCatalog('旧平台', 'https://example.test/tapnow')
  await page.getByRole('tab', { name: 'APIs & models', exact: true }).click()
  await api.getByText('旧平台', { exact: true }).first().waitFor()
})
