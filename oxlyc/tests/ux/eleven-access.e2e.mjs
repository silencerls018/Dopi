import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/eleven-access.fixture.tsx', 'eleven-access', async (page, { base }) => {
  page.setDefaultTimeout(6000)
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(base + '?clone')
  await page.getByText('当前使用 官方账号 · CLI', { exact: true }).waitFor()
  await page.locator('[data-clone-duration]').waitFor()
  assert.equal(await page.evaluate(() => globalThis.accessAudit.uploads), 0)

  await page.goto(base + '?clone&missing&en')
  await button('Connect ElevenLabs').waitFor()
  assert.equal(await page.locator('[data-clone-duration]').count(), 0)
  assert.equal(await page.evaluate(() => globalThis.accessAudit.uploads), 0)

  const indicator = page.locator('.model-service-dot')
  await page.goto(base)
  await button('刷新模型与音色').waitFor()
  await indicator.waitFor()
  await button('断开账号').click()
  await indicator.waitFor({ state: 'detached' })
  assert.equal(await button('刷新模型与音色').count(), 0)

  await page.goto(base + '?missing')
  await button('API Key').waitFor()
  assert.equal(await indicator.count(), 0)
  assert.equal(await button('刷新模型与音色').count(), 0)
  await button('API Key').click()
  await button('刷新模型与音色').waitFor()
  await indicator.waitFor()
  assert.deepEqual(await page.evaluate(() => globalThis.accessAudit.calls.filter(action => action !== 'status')), ['api'])
  console.log('PASS: voice clone and model service readiness use the selected connection, without implicit fallback or uploads')
})
