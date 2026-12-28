import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-native-assistant.fixture.tsx', 'qoder-login-return', async (page, { base, output }) => {
  await page.goto(base + '/?theme=dark')
  await page.getByText('Hermes 保存的原对话', { exact: true }).waitFor()
  await page.evaluate(() => {
    const audit = globalThis.nativeCanvasAudit
    const client = globalThis.oxlycDesktop.nativeCanvas
    const models = client.models
    audit.loggedIn = false
    audit.readsSinceLogin = 0
    client.models = async (agent, force) => {
      const result = await models(agent, force)
      if (agent !== 'qoder') return result
      // The terminal has opened, but the browser hasn't returned yet. No window focus event follows.
      if (!audit.loggedIn || ++audit.readsSinceLogin === 1) {
        return { ...result, loggedIn: false, models: [], message: 'Qoder 尚未登录，请登录后再验证连接。' }
      }
      if (!audit.catalogReady) return { ...result, loggedIn: true, models: [],
        message: 'Qoder 已登录，当前账号暂无可用模型。请在 Qoder 确认模型权限后重新读取。' }
      return result
    }
  })
  const native = page.getByRole('button', { name: '选择本机智能体', exact: true })
  await native.click()
  await native.click()
  await page.getByRole('dialog', { name: '选择本机智能体' }).getByRole('button', { name: 'Qoder', exact: true }).click()
  const composer = page.locator('.canvas-assistant__composer')
  const login = composer.getByRole('button', { name: '登录', exact: true })
  const send = composer.getByRole('button', { name: '发送', exact: true })
  const input = composer.getByRole('textbox', { name: '画布助手输入' })
  const draft = '帮我整理画布里的文字'
  await input.fill(draft)
  await login.click()
  const retry = composer.getByRole('button', { name: '重新读取模型', exact: true })
  await retry.waitFor({ timeout: 12000 })
  await composer.getByText(/Qoder 已登录，当前账号暂无可用模型/).waitFor()
  assert.equal(await login.count(), 0)
  assert.equal(await send.isDisabled(), true)
  assert.equal(await input.inputValue(), draft)
  await composer.screenshot({ path: path.join(output, 'signed-in.png'), animations: 'disabled' })
  await page.evaluate(() => { globalThis.nativeCanvasAudit.catalogReady = true })
  await retry.click()
  await composer.getByRole('combobox', { name: '本机对话模型' }).waitFor()
  assert.equal(await send.isEnabled(), true)
  assert.equal(await input.inputValue(), draft)
  assert.equal(await page.evaluate(() => globalThis.nativeCanvasAudit.requests.length), 0)
})
