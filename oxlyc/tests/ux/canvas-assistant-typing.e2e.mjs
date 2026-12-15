import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-native-assistant.fixture.tsx', 'canvas-assistant-typing', async (page, { base }) => {
  await page.goto(base + '?receipts=1')
  await page.getByRole('button', { name: '选择本机智能体', exact: true }).click()
  await page.getByRole('combobox', { name: '本机对话模型' }).selectOption('fixture-b')
  const input = page.getByRole('textbox', { name: '画布助手输入' })
  const send = page.getByRole('button', { name: '发送', exact: true })
  const stop = page.getByRole('button', { name: '停止回复', exact: true })
  const replies = page.locator('.canvas-chat__message')
  const start = async (text, count) => {
    await input.fill(text)
    await send.click()
    await page.waitForFunction(n => nativeCanvasAudit.requests.length === n, count)
  }
  await page.evaluate(() => nativeCanvasFixture.seedCanvas(Array.from({ length: 10 }, (_, i) => ({
    id: 'n' + i, kind: 'image', title: '素材' + i, categoryId: 'cast',
    position: { x: i * 300, y: 0 }, size: { width: 240, height: 180 },
    result: { id: 'r' + i, type: 'image', url: '/image/' + i + '.png', createdAt: 1 },
  })), []))
  await start('整理素材', 1)
  await page.evaluate(() => {
    nativeCanvasFixture.emit({ type: 'canvas-activity', activity: {
      id: 'read', toolName: 'oxlyc_read_canvas', label: '查看素材', status: 'done',
      references: Array.from({ length: 10 }, (_, i) => ({
        projectId: 'native-fixture', canvasId: 'canvas-one', kind: 'node', id: 'n' + i, label: '素材' + i,
      })),
    } })
    nativeCanvasFixture.emit({ type: 'content-delta', delta: '还在' })
    nativeCanvasFixture.emit({ type: 'content-delta', delta: '整理' })
    nativeCanvasFixture.emit({ type: 'result', result: { text: '整理完成' } })
  })
  await page.locator('.canvas-chat__show-more').click()
  await replies.first().locator('.canvas-chat__result').nth(9).waitFor()
  await start('继续生成', 2)
  await input.fill('排队任务')
  await send.click()
  const queue = page.getByRole('region', { name: '排队消息' })
  await queue.getByText('排队任务').waitFor()
  await input.fill('保留')
  // Compare actual React commits instead of imposing speed thresholds on different machines.
  const unchanged = await page.evaluateHandle(() => {
    const targets = [document.querySelector('.canvas-chat__message'), ...document.querySelectorAll('.canvas-chat__result')]
    const key = Object.keys(targets[0]).find(name => name.startsWith('__reactProps$'))
    if (!key || targets.length !== 11) throw new Error('Expected one historical reply with ten expanded cards')
    const props = targets.map(el => el[key])
    return () => targets.every((el, i) => el.isConnected && el[key] === props[i])
  })
  const cdp = await page.context().newCDPSession(page)
  for (const text of ['h', 'hu', 'hua', 'huab', 'huabu']) {
    await page.evaluate(() => nativeCanvasFixture.emit({ type: 'content-delta', delta: '段' }))
    await cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
  }
  await cdp.send('Input.insertText', { text: '画布' })
  await cdp.detach()
  await replies.last().getByText('段段段段段', { exact: true }).waitFor()
  assert.equal(await input.inputValue(), '保留画布')
  assert.equal(await unchanged.evaluate(check => check()), true, 'typing and streaming must leave history untouched')
  await unchanged.dispose()
  assert.equal(await replies.first().locator('.canvas-chat__body').innerText(), '整理完成')
  await input.fill('')
  // Stop in the same JS task as the last two deltas, before any queued publish can run.
  await stop.evaluate(button => {
    nativeCanvasFixture.emit({ type: 'content-delta', delta: '末' })
    nativeCanvasFixture.emit({ type: 'content-delta', delta: '尾' })
    button.click()
  })
  await replies.last().getByText('已停止', { exact: true }).waitFor()
  assert.equal(await replies.last().locator('.canvas-chat__body').innerText(), '段段段段段末尾')
  await queue.getByRole('button', { name: '立刻发送' }).click()
  await page.waitForFunction(() => nativeCanvasAudit.requests.length === 3)
  await page.evaluate(() => {
    nativeCanvasFixture.emit({ type: 'content-delta', delta: '部分' })
    nativeCanvasFixture.emit({ type: 'content-delta', delta: '回答' })
    nativeCanvasFixture.emit({ type: 'error', message: '测试中断' })
  })
  await replies.last().getByText('测试中断', { exact: true }).waitFor()
  assert.match(await replies.last().innerText(), /部分回答/)
  assert.equal(await page.evaluate(() => nativeCanvasAudit.cancelled.length), 1)
  await start('处理素材', 4)
  await page.evaluate(() => {
    nativeCanvasAudit.rejectNextApproval = true
    nativeCanvasFixture.emit({ type: 'content-delta', delta: '已读' })
    nativeCanvasFixture.emit({ type: 'content-delta', delta: '取素材' })
    nativeCanvasFixture.emit({ type: 'approval', approval: { id: 'legacy', kind: 'canvas', description: '整理素材' } })
  })
  await replies.last().getByText('已停止', { exact: true }).waitFor()
  assert.equal(await replies.last().locator('.canvas-chat__body').innerText(), '已读取素材')
  assert.match(await replies.last().getByRole('note', { name: '停止原因' }).innerText(), /执行授权未送达：测试回执失败/)
  console.log('PASS streaming, IME, stable history, expanded results, queue, final text, cancellation and failure')
})
