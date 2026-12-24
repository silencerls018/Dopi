import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/settings-performance.fixture.tsx', 'sixhome-settings', async (page, { base }) => {
  page.setDefaultTimeout(10000)
  await page.goto(base + '/?libtv=1&showcase=1&theme=dark')
  await page.evaluate(() => {
    window.test6 = { loggedIn: false, hasCredentials: true, mode: 'http', connectionState: 'unavailable' }
    window.oxlycDesktop.sixhome = {
      status: async () => window.test6,
      syncModels: async () => ({ image: 0, video: 16, added: ['Seedance 2.6'], failed: ['image'], skipped: 0 }),
      setConnectionMode: async mode => { window.test6.mode = mode; return { ok: true, mode } },
      logout: async () => {
        window.test6 = { loggedIn: false, hasCredentials: false, mode: 'http' }
        return { ok: true }
      },
    }
    window.addEventListener('oxlyc-models-refresh', () => { window.refreshed6 = true })
  })
  await page.getByRole('tab', { name: '模型与服务', exact: true }).click()
  await page.getByRole('tab', { name: 'API 与模型', exact: true }).click()
  await page.getByRole('searchbox', { name: '搜索平台或服务' }).fill('6home')
  await page.locator('.model-service-list').getByRole('button', { name: /^6home/i }).click()
  await page.getByText(/暂时无法连接 6home/).waitFor()
  assert.equal(await page.getByRole('button', { name: '同步 6home 模型' }).count(), 0)
  await page.evaluate(() => { window.test6 = { loggedIn: true, hasCredentials: true, mode: 'http' } })
  await page.getByRole('button', { name: '重新检查连接' }).click()
  await page.getByText(/已保存登录信息/).waitFor()
  await page.evaluate(() => { window.refreshed6 = false })
  await page.getByRole('button', { name: '同步 6home 模型' }).click()
  await page.locator('[role="status"]').filter({ hasText: /16 个视频模型.*Seedance 2.6.*生图列表读取失败/ }).first().waitFor()
  assert.equal(await page.evaluate(() => window.refreshed6), true)
  await page.getByRole('button', { name: '退出登录', exact: true }).click()
  const remember = page.getByRole('checkbox', { name: /记住账号密码/ })
  await remember.waitFor()
  assert.equal(await remember.isChecked(), false)
  await remember.check()
  await page.getByRole('button', { name: /浏览器驱动/ }).click()
  await page.waitForFunction(() => window.test6.mode === 'browser')
  assert.equal(await remember.isChecked(), true)
  console.log('PASS 6home settings offline / retry / partial update / picker refresh / logout / remember choice')
})
