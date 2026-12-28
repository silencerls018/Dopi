import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/settings-performance.fixture.tsx', 'settings-resilience', async (page, { base }) => {
  await page.goto(base)
  const file = page.getByRole('tab', { name: '文件与保存', exact: true })
  const general = page.getByRole('tab', { name: '通用', exact: true })
  const panel = page.locator('[data-settings-auto-save]')
  const toggle = panel.getByRole('switch')
  const error = panel.getByRole('alert')
  const idle = () => page.locator('[data-settings-auto-save][aria-busy="false"]').waitFor()
  await idle()
  assert.equal(await toggle.isChecked(), true)
  assert.deepEqual(await page.evaluate(() => window.settingsFixture.asyncCalls.filter(c => c === 'snapshot')), [])
  await general.click()
  await page.evaluate(() => {
    const api = window.oxlycDesktop.assets
    window.saveTest = { writes: [] }
    api.getAutoSavePrefs = () => new Promise(resolve => { window.saveTest.release = resolve })
    api.setAutoSavePrefs = async value => {
      window.saveTest.writes.push(value)
      throw new Error('disk full')
    }
  })
  await file.click()
  await page.waitForFunction(() => !!window.saveTest.release)
  assert.equal(await toggle.isDisabled(), true)
  await general.click()
  await page.evaluate(() => {
    window.oxlycDesktop.assets.getAutoSavePrefs = async () => { throw new Error('read failed') }
  })
  await file.click()
  await error.waitFor()
  assert.equal(await toggle.isDisabled(), true)
  await page.evaluate(() => {
    window.oxlycDesktop.assets.getAutoSavePrefs = async () => ({ enabled: false, dir: 'D:/new' })
  })
  await error.getByRole('button').click()
  await idle()
  await error.waitFor({ state: 'detached' })
  await page.evaluate(() => window.saveTest.release({ enabled: true, dir: 'D:/old' }))
  await toggle.focus()
  assert.equal(await toggle.isChecked(), false)
  await toggle.press('Space')
  await error.waitFor()
  assert.equal(await toggle.isChecked(), false)
  assert.deepEqual(await page.evaluate(() => window.saveTest.writes), [{ enabled: true, dir: 'D:/new' }])
  await page.evaluate(() => {
    window.oxlycDesktop.assets.setAutoSavePrefs = value => new Promise(resolve => {
      window.saveTest.writes.push(value)
      window.saveTest.finish = () => resolve(value)
    })
  })
  await toggle.press('Space')
  await page.waitForFunction(() => !!window.saveTest.finish)
  assert.equal(await toggle.isDisabled(), true)
  await page.evaluate(() => window.saveTest.finish())
  await idle()
  assert.equal(await toggle.isChecked(), true)
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press('Escape')
    await panel.waitFor({ state: 'detached' })
    await page.getByRole('button', { name: '打开设置', exact: true }).click()
    await idle()
  }
  assert.equal(await page.evaluate(() => window.saveTest.writes.length), 2)
  assert.equal(await page.evaluate(() => window.settingsFixture.asyncCalls.includes('snapshot')), false)
  console.log('PASS pending read, stale response, read/write failure, retry, delayed save and 20 reopen cycles')
})
