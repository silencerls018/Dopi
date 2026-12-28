import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'
import { checkProjectApiShortcut, openLegacyAccounts } from './helpers/projectRoleApis.mjs'

await withProductionFixture('tests/ux/settings-performance.fixture.tsx', 'settings-crew-privacy', async (page, { base, output }) => {
  const tab = name => page.locator('[data-settings-tab="' + name + '"]').click()
  const crew = page.locator('[data-crew-advanced][data-crew-collaboration]')
  const general = page.locator('section.settings-group').filter({ has: page.locator('[data-screenshot-settings]') })
  const revoke = crew.getByRole('button', { name: '关闭旧版历史搜索' })
  const toggle = crew.getByLabel('A2A 角色协作', { exact: true })
  const openAdvanced = async () => {
    await tab('runtime')
    const expand = crew.getByRole('button', { name: '高级选项' })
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
    assert.equal(await crew.getByRole('button', { name: '恢复默认', exact: true }).count(), 0)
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
  // Existing shortcuts open the API pane. A new project has no overrides to edit.
  await page.goto(base + '?roles&projectId=test-crew')
  await page.locator('[data-project-role-apis]').getByText(/当前项目没有独立的角色 API/).waitFor()
  assert.equal(await page.locator('[data-settings-tab="roles"]').count(), 0)
  for (const name of ['模型与服务', 'API 与模型']) {
    assert.equal(await page.getByRole('tab', { name, exact: true }).getAttribute('aria-selected'), 'true')
  }
  await page.waitForFunction(() => window.settingsFixture.asyncCalls.includes('maintenance:test-crew'))
  assert.equal(await page.getByRole('button', { name: '角色对话 API' }).count(), 0)
  assert.equal(await page.evaluate(() => window.settingsFixture.runtimeProbes), 0)

  await openAdvanced()
  await crew.getByText('剧组岗位模板', { exact: true }).waitFor()
  await crew.getByRole('button', { name: '选择岗位', exact: true }).waitFor()
  assert.equal(await crew.locator('[data-crew-wiki]').count(), 0, 'Empty wikis stay out of settings')
  const restore = crew.getByRole('button', { name: '恢复默认', exact: true })
  const confirmation = page.locator('[data-confirm-dialog="confirm"]')
  await restore.click()
  await confirmation.locator('[data-confirm-dialog-cancel]').click()
  await confirmation.waitFor({ state: 'hidden' })
  assert.deepEqual(await page.evaluate(() => window.settingsFixture.writes), [])
  await restore.click()
  await confirmation.getByText('恢复「导演」的默认设置？', { exact: true }).waitFor()
  await confirmation.locator('[data-confirm-dialog-confirm]').click()
  await page.waitForFunction(() => window.settingsFixture.writes.length > 0)
  assert.deepEqual(await page.evaluate(() => window.settingsFixture.writes), ['restore:test-crew:director'])

  await page.goto(base + '?projectId=test-crew&wiki&legacyWiki')
  await openAdvanced()
  const wiki = crew.locator('[data-crew-wiki]')
  const director = wiki.getByLabel('导演的 Wiki 阅读权限', { exact: true })
  const editor = wiki.getByLabel('剪辑师的 Wiki 阅读权限', { exact: true })
  assert.equal(await director.isChecked(), false)
  assert.equal(await editor.isChecked(), true)
  await director.press('Space')
  await page.waitForFunction(() => window.settingsFixture.writes.length === 1)
  await editor.press('Space')
  await page.waitForFunction(() => window.settingsFixture.writes.length === 2)
  assert.deepEqual(await page.evaluate(() => window.settingsFixture.writes), [
    'role:test-crew:director:{"wikiReadEnabled":true}',
    'role:test-crew:editor:{"wikiReadEnabled":false}',
  ])
  await tab('general')
  await openAdvanced()
  assert.equal(await director.isChecked(), true)
  assert.equal(await editor.count(), 0, 'Empty legacy wiki disappears after permission is revoked')
  await page.goto(base + '?projectId=test-crew&showcase')
  const accounts = await openLegacyAccounts(page)
  for (const name of ['WorkBuddy', 'Codex']) {
    await accounts.getByRole('tab', { name, exact: true }).click()
    await checkProjectApiShortcut(page, accounts.locator('[data-account-actions]'))
    assert.equal(await accounts.getByRole('tab', { name, exact: true }).getAttribute('aria-selected'), 'true')
  }
  console.log('PASS advanced crew settings, legacy navigation, restore confirmation, privacy and Wiki permissions')
})
