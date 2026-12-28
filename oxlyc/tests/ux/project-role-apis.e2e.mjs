import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

// Use the full settings dialog and the packaged app's hash routing. Only the
// project snapshots are synthetic. The mock holds the first request across a navigation.
await withProductionFixture('tests/ux/settings-performance.fixture.tsx', 'project-role-apis', async (page, { base, output }) => {
  page.setDefaultTimeout(10000)
  await page.goto(base + '?ai#/studio?projectId=first')
  await page.getByRole('tab', { name: 'API 与模型', exact: true }).waitFor()
  await page.evaluate(() => {
    const profiles = window.oxlycDesktop.roleProfiles
    window.apiReads = []
    profiles.maintenance = async project => {
      const role = { id: 'director', name: '导演', defaultsAvailable: true, apiMode: 'custom', hasCustomApi: true, wikiReadEnabled: false, wikiHasContent: false }
      const broken = { ...role, id: 'editor', name: '剪辑师', apiMode: 'general', hasCustomApi: false, settingsUnavailable: true }
      return { ok: true, roles: project === 'empty' ? [] : project === 'broken' ? [broken, role] : [role] }
    }
    profiles.getApiSettings = async (project, roleId) => {
      window.apiReads.push(project + '/' + roleId)
      if (project === 'first') await new Promise(resolve => { window.finishOldRead = resolve })
      return { ok: true, settings: { roleId, apiMode: 'custom', customApiBaseUrl: 'https://example.invalid/v1',
        customApiType: 'openai-compatible', customApiModel: project, customApiKey: 'test-only-' + project } }
    }
  })
  const go = project => page.evaluate(id => { location.hash = '/studio?projectId=' + id }, project)
  const panel = page.locator('[data-project-role-apis]')
  const open = panel.getByRole('button', { name: '项目角色 API', exact: true })
  const key = panel.locator('input[type=password]')
  await page.getByRole('tab', { name: 'API 与模型', exact: true }).click()
  assert.equal(await open.getAttribute('aria-expanded'), 'false')
  assert.deepEqual(await page.evaluate(() => window.apiReads), [])
  await open.click()
  await page.waitForFunction(() => !!window.finishOldRead)
  await go('second')
  await page.waitForFunction(() => document.querySelector('[data-project-role-apis] button')?.getAttribute('aria-expanded') === 'false')
  await open.click()
  assert.equal(await key.inputValue(), 'test-only-second')
  await page.evaluate(() => window.finishOldRead())
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.equal(await key.inputValue(), 'test-only-second')
  await page.getByRole('dialog', { name: '设置' }).screenshot({ path: path.join(output, 'connections.png') })
  await go('empty')
  await panel.waitFor({ state: 'detached' })
  await go('broken')
  await open.click()
  await panel.getByRole('alert').filter({ hasText: /无法读取这个岗位/ }).waitFor()
  assert.equal(await key.count(), 0)
  assert.equal(await panel.getByRole('button', { name: '保存连接' }).count(), 0)
  await panel.getByRole('button', { name: '选择角色' }).click()
  await page.getByRole('option', { name: '导演', exact: true }).click()
  assert.equal(await key.inputValue(), 'test-only-broken')
  assert.deepEqual(await page.evaluate(() => window.apiReads), ['first/director', 'second/director', 'broken/director'])
  assert.deepEqual(await page.evaluate(() => window.settingsFixture.writes), [])
  await page.locator('[data-settings-tab="runtime"]').click()
  const advanced = page.locator('[data-crew-advanced]')
  await advanced.getByRole('button', { name: '高级选项' }).click()
  await advanced.getByText(/无法读取这个岗位/).waitFor()
  await advanced.getByRole('button', { name: '选择岗位' }).getByText('导演').waitFor()
  await advanced.scrollIntoViewIfNeeded()
  await page.getByRole('dialog', { name: '设置' }).screenshot({ path: path.join(output, 'advanced.png') })
  console.log('PASS scoped API reads, out-of-order project changes, damaged settings and template isolation')
})
