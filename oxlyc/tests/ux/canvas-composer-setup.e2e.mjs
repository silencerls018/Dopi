import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-native-assistant.fixture.tsx', 'canvas-composer-setup', async (page, { base }) => {
  await page.goto(base + '/?theme=dark')
  await page.getByText('Hermes 保存的原对话', { exact: true }).waitFor()
  await page.evaluate(() => {
    globalThis.nativeCanvasAudit.loggedIn = false
    const client = globalThis.oxlycDesktop.nativeCanvas
    const models = client.models
    client.models = async (agent, force) => {
      const result = await models(agent, force)
      if (agent !== 'gemini' || result.loggedIn) return result
      return { ...result, models: [], message: 'Antigravity 尚未登录。在终端运行一次 agy 完成登录后刷新。' }
    }
  })
  const native = page.getByRole('button', { name: '选择本机智能体', exact: true })
  await native.click() // Switch from Hermes, then open the client picker.
  await native.click()
  await page.getByRole('dialog', { name: '选择本机智能体' }).getByRole('button', { name: 'Gemini', exact: true }).click()

  const composer = page.locator('.canvas-assistant__composer')
  const input = composer.getByRole('textbox', { name: '画布助手输入' })
  const send = composer.getByRole('button', { name: '发送', exact: true })
  const model = composer.getByRole('combobox', { name: '本机对话模型' })
  const notice = composer.locator('.canvas-assistant__composer-notice')
  const draft = '帮我整理画布里的文字'
  await notice.getByText('Antigravity 尚未登录', { exact: true }).waitFor()
  await input.fill(draft)
  assert.equal(await send.isDisabled(), true)
  assert.equal(await model.count(), 0)
  const hint = notice.getByText(/在终端运行一次 agy/)
  assert.equal(await hint.isVisible(), false)
  const [statusBox, inputBox, sendBox] = await Promise.all([notice.boundingBox(), input.boundingBox(), send.boundingBox()])
  assert.ok(statusBox.y + statusBox.height <= inputBox.y, 'Connection actions should stay above the draft')
  assert.ok(inputBox.y + inputBox.height <= sendBox.y, 'The draft should have its own row above the toolbar')
  await notice.locator('summary').click()
  await hint.waitFor()
  await page.evaluate(() => globalThis.nativeCanvasFixture.resize(280))
  await page.waitForFunction(() => globalThis.document.querySelector('.canvas-assistant').getBoundingClientRect().width <= 281)
  for (const element of [composer, notice, composer.locator('.canvas-assistant__native-toolbar')]) {
    assert.ok(await element.evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'Narrow composer should fit its panel')
  }
  const queries = await page.evaluate(() => globalThis.nativeCanvasAudit.modelQueries.length)
  await notice.getByRole('button', { name: '验证连接' }).click()
  await page.waitForFunction(count => globalThis.nativeCanvasAudit.modelQueries.length > count, queries)
  assert.equal(await input.inputValue(), draft)
  await notice.getByRole('button', { name: '登录', exact: true }).click()
  await notice.waitFor({ state: 'hidden' })
  await model.waitFor()
  assert.equal(await model.inputValue(), 'gemini-a')
  assert.equal(await input.inputValue(), draft)
  assert.equal(await send.isEnabled(), true)
  const [picker, submit] = await Promise.all([model.boundingBox(), send.boundingBox()])
  assert.ok(picker.x + picker.width <= submit.x && Math.abs(picker.y + picker.height / 2 - submit.y - submit.height / 2) < 2,
    'A connected model and send button should share one row at minimum width')
  await send.click()
  await page.waitForFunction(() => globalThis.nativeCanvasAudit.requests.length === 1)
  assert.equal(await page.evaluate(() => globalThis.nativeCanvasAudit.requests[0].model), 'gemini-a')
})
