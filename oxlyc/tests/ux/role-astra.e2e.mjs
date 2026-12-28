import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/role-astra.fixture.tsx', 'astra-role-settings', async (page, { base, output }) => {
  await page.goto(`${base}/?projectId=astra-fixture`)
  await page.getByRole('button', { name: '接口类型', exact: true }).click()
  await page.getByRole('option', { name: 'Codex · ChatGPT 登录', exact: true }).click()
  await page.getByRole('button', { name: '检查 Codex 登录', exact: true }).click()
  await page.getByText('已登录，模型调用待验证', { exact: true }).waitFor()
  assert.equal(await page.locator('input[type=password]').count(), 0)
  assert.equal(await page.getByRole('button', { name: '获取模型列表', exact: true }).count(), 0)
  assert.equal(await page.locator('input[value="https://relay.example/v1"]').count(), 0)
  assert.equal(await page.locator('input[value="gpt-6-astra"]').count(), 1)
  assert.equal(await page.evaluate(() => window.astraAudit.apiCalls), 0)
  const save = page.getByRole('button', { name: '保存连接', exact: true })
  await save.click()
  await page.waitForFunction(() => window.astraAudit.saved?.customApiType === 'codex-login')
  assert.equal(await page.evaluate(() => window.astraAudit.saved.customApiModel), 'gpt-6-astra')
  assert.deepEqual(await page.evaluate(() => ['soul', 'skills', 'wikiReadEnabled'].filter(k => k in window.astraAudit.saved)), [])
  await page.evaluate(() => { window.astraAudit.failSave = true })
  await save.click()
  await page.getByText('Codex 登录已失效，请重新登录后重试。', { exact: true }).waitFor()
  await page.screenshot({ path: path.join(output, 'codex-login.png'), fullPage: true })
  console.log('PASS: Codex selection, no key required, login-only check, persistence and actionable failure')
})
