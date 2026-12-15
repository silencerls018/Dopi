import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/settings-performance.fixture.tsx', 'settings-crew-privacy', async (page, { base, output }) => {
  const tab = name => page.locator('[data-settings-tab="' + name + '"]').click()
  const crew = page.locator('[data-crew-collaboration]')
  const general = page.locator('section.settings-group').filter({ has: page.locator('[data-screenshot-settings]') })
  const revoke = crew.getByRole('button', { name: '关闭旧版历史搜索' })
  const toggle = crew.getByLabel('A2A 角色协作', { exact: true })
  const openAdvanced = async () => {
    await tab('roles')
    const expand = crew.getByRole('button', { name: '剧组高级选项' })
    assert.equal(await expand.getAttribute('aria-expanded'), 'false')
    await expand.click()
    await toggle.waitFor({ state: 'attached' })
  }
  for (const upgraded of [false, true]) {
    await page.goto(base + (upgraded ? '?legacySearch' : ''))
    await tab('general')
    await general.waitFor()
    assert.equal(await crew.count(), 0)
    assert.equal(await page.getByText(/协作与会话|历史会话搜索|画布滚轮|A2A 角色协作/).count(), 0)
    assert.equal(await general.locator('[data-screenshot-accelerator]').count(), 0)
    await general.screenshot({ path: path.join(output, 'general.png') })
    await general.getByLabel('全局截图热键', { exact: true }).press('Space')
    await general.locator('[data-screenshot-accelerator]').first().waitFor()
    await general.screenshot({ path: path.join(output, 'hotkeys.png') })
    await openAdvanced()
    assert.equal(await toggle.isChecked(), false)
    await toggle.press('Space')
    await page.waitForFunction(() => document.querySelector('[data-crew-collaboration] input:checked'))
    assert.equal(await revoke.count(), upgraded ? 1 : 0)
    await crew.screenshot({ path: path.join(output, upgraded ? 'legacy.png' : 'crew.png') })
    if (upgraded) {
      await crew.getByText(/关闭后无法在设置中重新开启/).waitFor()
      await crew.evaluate(el => { el.style.width = '340px' })
      assert.equal(await crew.evaluate(el => el.scrollWidth <= el.clientWidth), true)
      await crew.screenshot({ path: path.join(output, 'legacy-narrow.png') })
      await revoke.click()
      await revoke.waitFor({ state: 'detached' })
    }
    await tab('general')
    await openAdvanced()
    assert.equal(await toggle.isChecked(), true)
    assert.equal(await revoke.count(), 0)
  }
  console.log('PASS general settings, advanced crew controls, legacy permission and independent saves')
})
