import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-native-assistant.fixture.tsx', 'canvas-followup-receipts', async (page, { base, output }) => {
  await page.goto(base + '?receipts=1&direct=1&theme=dark')
  await page.getByText('Hermes 保存的原对话', { exact: true }).waitFor()
  await page.evaluate(() => nativeCanvasFixture.resize(440))
  const input = page.getByRole('textbox', { name: '画布助手输入' })
  const button = (name, root = page) => root.getByRole('button', { name, exact: true })
  const queue = page.getByRole('region', { name: '排队消息', exact: true })
  const sendNow = button('立即发送', queue)
  const messages = page.locator('.canvas-assistant__messages')
  const say = async text => { await input.fill(text); await button('发送').click() }
  const ready = () => page.evaluate(() => nativeCanvasFixture.emitHermes({ type: 'steer-ready', ready: true }))
  const finish = async text => {
    await page.evaluate(text => nativeCanvasFixture.finishHermes(text), text)
    await button('停止回复').waitFor({ state: 'hidden' })
  }
  const edit = async text => {
    await button('修改', queue).click()
    await queue.getByRole('textbox', { name: '修改排队消息' }).fill(text)
    await button('保存', queue).click()
    await queue.getByText(text, { exact: true }).waitFor()
  }
  await say('给这段话起个标题')
  await page.waitForFunction(() => nativeCanvasAudit.hermesRequests.length === 1)
  await say('标题里保留夏天')
  await queue.getByText('已排队').waitFor()
  assert.equal(await sendNow.count(), 0)
  await ready()
  await sendNow.waitFor()
  await queue.screenshot({ path: path.join(output, 'available.png') })
  await sendNow.click()
  await messages.getByText('标题里保留夏天', { exact: true }).waitFor()
  await page.evaluate(() => nativeCanvasFixture.emitHermes({ type: 'content-delta', delta: '初稿' }))
  await say('再补一句结尾')
  await sendNow.click()
  await messages.getByText('再补一句结尾', { exact: true }).waitFor()
  const steers = await page.evaluate(() => nativeCanvasAudit.steers)
  assert.ok(steers.length === 2 && steers.every(row => row.sessionId === 'hermes-1' && row.messageId))
  assert.notEqual(steers[0].messageId, steers[1].messageId)
  await page.evaluate(() => {
    nativeCanvasFixture.emitHermes({ type: 'steer-ready', ready: false })
    const { messageId, text } = nativeCanvasAudit.steers[1]
    nativeCanvasFixture.emitHermes({ type: 'steer-pending', messageIds: [messageId], input: text })
  })
  await finish('初稿完成')
  await queue.getByRole('status', { name: /未处理这条补充/ }).waitFor()
  await queue.screenshot({ path: path.join(output, 'returned.png') })
  await messages.getByText('初稿完成', { exact: true }).waitFor()
  assert.equal(await messages.getByText('再补一句结尾', { exact: true }).count(), 0)
  assert.equal(await messages.getByText('标题里保留夏天', { exact: true }).count(), 1)
  await edit('结尾只要一句')
  assert.equal(await page.evaluate(() => nativeCanvasAudit.hermesRequests.length), 1)
  await sendNow.click()
  await page.waitForFunction(() => nativeCanvasAudit.hermesRequests.length === 2)
  await ready()
  await page.evaluate(() => {
    const agents = window.oxlycDesktop.agents
    const original = agents.steerChatV2
    agents.steerChatV2 = async (...args) => {
      const receipt = await original(...args)
      await new Promise(resolve => { nativeCanvasFixture.completeReceipt = resolve })
      return receipt
    }
  })
  for (const pending of [true, false]) {
    const text = pending ? '这条没有处理' : '这条已收到'
    await say(text)
    await sendNow.evaluate(button => { button.click(); button.click() })
    await queue.getByText('确认中').waitFor()
    assert.ok(await button('删除', queue).isDisabled() && await button('修改', queue).isDisabled())
    if (pending) await page.evaluate(() => nativeCanvasFixture.emitHermes({ type: 'steer-pending',
      messageIds: [nativeCanvasAudit.steers.at(-1).messageId] }))
    await finish(pending ? '第二轮完成' : '第三轮完成')
    await page.evaluate(() => nativeCanvasFixture.completeReceipt())
    if (pending) {
      await queue.getByRole('status', { name: /未处理这条补充/ }).waitFor()
      assert.equal(await messages.getByText(text, { exact: true }).count(), 0)
      await button('删除', queue).click()
      await say('第三轮任务')
      await page.waitForFunction(() => nativeCanvasAudit.hermesRequests.length === 3)
      await ready()
    } else {
      await messages.getByText(text, { exact: true }).waitFor()
      assert.equal(await messages.getByText(text, { exact: true }).count(), 1)
      assert.equal(await queue.count(), 0)
    }
  }
  assert.deepEqual(await page.evaluate(() => [nativeCanvasAudit.hermesRequests.length, nativeCanvasAudit.steers.length]), [3, 4])
  await button('Dopi API').click()
  await page.getByRole('combobox', { name: 'Dopi API 对话模型' }).selectOption({ label: 'Hermes 测试模型 B' })
  await say('分析第一段')
  await page.waitForFunction(() => nativeCanvasAudit.requests.length === 1)
  await say('不要发送这条')
  await queue.getByText('已排队').waitFor()
  assert.equal(await sendNow.count(), 0)
  await button('删除', queue).click()
  await say('给一个标题')
  await edit('给三个标题')
  await queue.screenshot({ path: path.join(output, 'waiting.png') })
  await page.evaluate(() => nativeCanvasFixture.emit({ type: 'result', result: { text: '分析完毕' } }))
  await page.waitForFunction(() => nativeCanvasAudit.requests.length === 2)
  assert.deepEqual(await page.evaluate(() => nativeCanvasAudit.requests.map(row => row.message)), ['分析第一段', '给三个标题'])
  assert.deepEqual(await page.evaluate(() => [nativeCanvasAudit.steers.length, nativeCanvasAudit.cancelled.length]), [4, 0])
  console.log('PASS readiness, double click, late acknowledgements, pending recovery, held edits and Dopi API queue')
})
