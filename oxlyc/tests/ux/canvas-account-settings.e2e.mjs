/* global window */
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/settings-performance.fixture.tsx', 'canvas-account-settings', async (page, { base, output }) => {
  const panel = page.locator('[data-canvas-agent-panel="codex"]')
  const state = value => panel.locator(`.canvas-agent-status[data-state="${value}"]`).waitFor()
  const account = panel.locator('[data-canvas-account="codex"]')
  const change = account.locator('[data-account-action="switch"]')
  const logout = account.locator('[data-account-action="logout"]')
  const calls = () => page.evaluate(() => window.canvasAgentFixture.calls)
  const identities = async () => (await calls()).filter(call => call.action === 'accountInfo')
  const changes = () => page.evaluate(() => window.canvasAgentFixture.changes)
  const scan = async () => {
    const start = (await calls()).length
    await page.getByRole('button', { name: '刷新本机助手', exact: true }).click()
    await page.waitForFunction(start => window.canvasAgentFixture.calls.slice(start).some(call => call.agent === 'codex' && call.verify === false), start)
  }
  await page.goto(`${base}/?ai=1&theme=dark`)
  await page.locator('[data-canvas-agent-panel="workbuddy"] .canvas-agent-status[data-state="installed"]').waitFor()
  await page.evaluate(() => {
    const fixture = window.canvasAgentFixture
    fixture.installed.add('codex')
    fixture.signedIn.add('codex')
    fixture.changes = []
    window.oxlycDesktop.nativeCanvas.onClientSetupChanged(snapshot => {
      const changed = snapshot.clients.codex?.changed
      if (changed?.revision === snapshot.revision) fixture.changes.push(changed.action)
    })
  })
  await page.getByRole('tab', { name: 'Codex', exact: true }).click()
  await state('installed')
  await scan()
  await state('installed')
  assert.deepEqual(await identities(), [])
  assert.equal(await account.count(), 0)

  await panel.getByRole('button', { name: '验证连接', exact: true }).click()
  await state('ready')
  await account.getByText('a***@example.test', { exact: true }).waitFor()
  assert.equal(await change.innerText(), '更换账号')
  assert.equal(await logout.innerText(), '退出账号')
  assert.deepEqual(await identities(), [{ action: 'accountInfo', agent: 'codex' }])
  await panel.screenshot({ path: path.join(output, 'codex-account.png'), animations: 'disabled' })
  await scan()
  await state('ready')
  assert.equal((await identities()).length, 1, 'A passive installation scan must not reread the account')

  await logout.click()
  await account.getByRole('button', { name: '确认退出' }).waitFor()
  assert.ok(await account.getByRole('button', { name: '取消' }).evaluate(node => node === document.activeElement))
  await page.keyboard.press('Escape')
  await logout.waitFor()
  await state('ready')
  assert.deepEqual(await changes(), [])
  assert.equal(await account.getByRole('alert').count(), 0)
  assert.equal(await account.getByText('a***@example.test', { exact: true }).isVisible(), true)

  await page.evaluate(() => { window.canvasAgentFixture.holdSwitchLogin = true })
  await change.click()
  await account.getByRole('button', { name: '确认更换' }).click()
  await page.waitForFunction(() => typeof window.canvasAgentFixture.releaseSwitchLogin === 'function')
  await panel.getByText('a***@example.test', { exact: true }).waitFor({ state: 'hidden' })
  assert.deepEqual(await changes(), ['logout'])
  assert.equal(await page.evaluate(() => window.canvasAgentFixture.signedIn.has('codex')), false)
  await page.evaluate(() => window.canvasAgentFixture.releaseSwitchLogin())
  await state('ready')
  await account.getByText('b***@example.test', { exact: true }).waitFor()
  assert.deepEqual(await changes(), ['logout', 'login'])
  assert.equal(await panel.getByText('a***@example.test', { exact: true }).count(), 0)
  await page.setViewportSize({ width: 390, height: 844 })
  assert.ok(await panel.evaluate(element => element.scrollWidth <= element.clientWidth + 1))

  await logout.click()
  await account.getByRole('button', { name: '确认退出' }).click()
  await state('needLogin')
  await panel.getByRole('button', { name: '登录', exact: true }).waitFor()
  assert.deepEqual(await changes(), ['logout', 'login', 'logout'])
  assert.equal(await panel.locator('[data-account-action]').count(), 0)
  assert.equal(await panel.getByText('b***@example.test', { exact: true }).count(), 0)
  assert.equal(await page.evaluate(() => window.canvasAgentFixture.signedIn.has('workbuddy')), true)
  assert.deepEqual((await calls()).filter(call => ['switch', 'logout', 'login'].includes(call.action)), [
    { action: 'switch', agent: 'codex' }, { action: 'logout', agent: 'codex' },
  ])
  assert.deepEqual(await page.evaluate(() => window.settingsFixture.writes), [])
  console.log('PASS: passive discovery, verified masked identity, cancel, switch, signed-out state and account isolation')
})
