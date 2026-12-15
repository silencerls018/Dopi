import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-native-assistant.fixture.tsx', 'canvas-doubao-switch-account', async (page, { base }) => {
  await page.goto(base)
  const agentMenu = page.getByRole('button', { name: '选择本机智能体' })
  await agentMenu.click()
  await agentMenu.click()
  await page.getByRole('dialog', { name: '选择本机智能体' }).getByRole('button', { name: '豆包', exact: true }).click()
  await page.getByRole('combobox', { name: '本机对话模型' }).waitFor()

  const input = page.getByRole('textbox', { name: '画布助手输入' })
  const send = page.getByRole('button', { name: '发送', exact: true })
  const history = page.getByRole('button', { name: '会话历史', exact: true })
  const queue = page.getByRole('region', { name: '排队消息' })
  assert.equal(await page.getByRole('button', { name: '切换豆包账号' }).count(), 0)
  const returnFromDoubao = account => page.evaluate(key => {
    window.dispatchEvent(new Event('blur'))
    nativeCanvasAudit.doubaoAccount = key
    window.dispatchEvent(new Event('focus'))
  }, account)
  const reply = async (message, answer, count) => {
    await input.fill(message)
    await send.click()
    await page.waitForFunction(expected => nativeCanvasAudit.requests.length === expected, count)
    const request = await page.evaluate(() => nativeCanvasAudit.requests.at(-1))
    await page.evaluate(text => nativeCanvasFixture.emit({ type: 'result', result: { text } }), answer)
    await page.getByText(answer, { exact: true }).waitFor()
    return request
  }

  const accountA = 'a'.repeat(64), accountB = 'b'.repeat(64)
  const first = await reply('甲账号原对话', '甲账号答复', 1)
  assert.equal(first.expectedDoubaoAccount, accountA)
  await input.fill('甲账号未完成任务')
  await send.click()
  await page.waitForFunction(() => nativeCanvasAudit.requests.length === 2)
  await input.fill('只属于甲账号的排队内容')
  await send.click()
  await queue.getByText('只属于甲账号的排队内容', { exact: true }).waitFor()
  await page.evaluate(() => nativeCanvasFixture.emit({ type: 'error', message: '测试中断，保留排队文字' }))
  await page.getByText('测试中断，保留排队文字', { exact: true }).waitFor()
  await input.fill('甲账号保留的草稿')
  await page.evaluate(() => { nativeCanvasAudit.deferNextModels = 'doubao' })
  await returnFromDoubao(accountA)
  await page.waitForFunction(() => nativeCanvasAudit.deferNextModels === '')
  assert.equal(await send.isDisabled(), true)
  await page.evaluate(() => nativeCanvasFixture.finishModels())
  await page.locator('button[aria-label="发送"]:enabled').waitFor()
  assert.equal(await input.inputValue(), '甲账号保留的草稿')
  assert.equal(await page.getByText('甲账号答复', { exact: true }).count(), 1)
  assert.equal(await page.evaluate(() => nativeCanvasAudit.requests.length), 2)

  await page.evaluate(() => { nativeCanvasAudit.rejectNextModels = 'doubao' })
  await returnFromDoubao(accountB)
  await page.getByRole('alert').filter({ hasText: '测试目录连接暂时超时' }).waitFor()
  assert.equal(await send.isDisabled(), true)
  assert.equal(await input.inputValue(), '甲账号保留的草稿')
  await returnFromDoubao(accountB)
  await page.getByText('甲账号答复', { exact: true }).waitFor({ state: 'hidden' })
  assert.equal(await input.inputValue(), '')
  assert.equal(await page.getByText('甲账号答复', { exact: true }).count(), 0)
  assert.equal(await queue.count(), 0)
  const second = await reply('乙账号原对话', '乙账号答复', 3)
  assert.equal(second.expectedDoubaoAccount, accountB)
  assert.notEqual(first.threadId, second.threadId)

  await history.click()
  await page.getByRole('dialog', { name: '会话历史' }).getByRole('button', { name: '甲账号原对话', exact: true }).click()
  await page.getByText('甲账号答复', { exact: true }).waitFor()
  assert.equal(await input.count(), 0)
  await page.getByRole('button', { name: '返回画布助手' }).click()
  await page.getByText('乙账号答复', { exact: true }).waitFor()

  await page.evaluate(() => { nativeCanvasAudit.deferNextModels = 'doubao' })
  await returnFromDoubao(accountB)
  await page.waitForFunction(() => nativeCanvasAudit.deferNextModels === '')
  await returnFromDoubao(accountA)
  await page.evaluate(() => nativeCanvasFixture.finishModels())
  await page.getByText('甲账号答复', { exact: true }).waitFor()
  assert.equal(await page.getByText('乙账号答复', { exact: true }).count(), 0)
  assert.equal(await input.inputValue(), '甲账号保留的草稿')
  await queue.getByText('只属于甲账号的排队内容', { exact: true }).waitFor()
  await queue.getByRole('button', { name: '删除', exact: true }).click()
  const resumed = await reply('甲账号继续', '甲账号第二条答复', 4)
  assert.equal(resumed.threadId, first.threadId)
  assert.equal(resumed.expectedDoubaoAccount, accountA)
  await page.waitForFunction(() => {
    const saved = nativeCanvasAudit.writes.at(-1)?.roles?.['canvas-native-doubao:canvas-one']?.generation
    return saved?.threads?.some(chat => chat.doubaoAccountKey === 'a'.repeat(64)) &&
      saved.threads.some(chat => chat.doubaoAccountKey === 'b'.repeat(64))
  })
  assert.equal(await page.evaluate(() => nativeCanvasAudit.doubaoSwitchOpens), 0)

  await page.evaluate(() => {
    const legacy = (id, title, time) => ({ id, title, createdAt: time, updatedAt: time, messages: [{ id, role: 'user', content: title }] })
    const generation = { activeId: 'legacy-a', threads: [legacy('legacy-a', '旧版甲账号对话', 1), legacy('legacy-b', '旧版乙账号对话', 2)] }
    sessionStorage.setItem('receipt-conversations', JSON.stringify({ v: 3, roles: { 'canvas-native-doubao:canvas-one': { generation } } }))
    sessionStorage.setItem('doubao-legacy-owners', JSON.stringify({ 'legacy-a': 'a'.repeat(64), 'legacy-b': 'b'.repeat(64) }))
  })
  await page.goto(base + '/?receipts')
  await page.getByText('旧版甲账号对话', { exact: true }).waitFor()
  await returnFromDoubao(accountB)
  await page.getByText('旧版乙账号对话', { exact: true }).waitFor()
  assert.equal(await page.getByText('旧版甲账号对话', { exact: true }).count(), 0)
  const legacy = await reply('乙账号续聊旧版', '乙账号的旧版会话已恢复', 1)
  assert.equal(legacy.threadId, 'legacy-b')
  assert.equal(legacy.expectedDoubaoAccount, accountB)

  await returnFromDoubao(accountA)
  await page.getByText('旧版甲账号对话', { exact: true }).waitFor()
  await input.fill('甲账号正在运行的任务')
  await send.click()
  await page.waitForFunction(() => nativeCanvasAudit.requests.length === 2)
  await returnFromDoubao(accountB)
  await page.evaluate(() => nativeCanvasFixture.emit({ type: 'result', result: { text: '只属于甲账号的任务结果' } }))
  await page.getByText('乙账号的旧版会话已恢复', { exact: true }).waitFor()
  assert.equal(await page.getByText('只属于甲账号的任务结果', { exact: true }).count(), 0)
  await returnFromDoubao(accountA)
  await page.getByText('只属于甲账号的任务结果', { exact: true }).waitFor()
  await page.getByRole('button', { name: '收起助手' }).click()
  await returnFromDoubao(accountB)
  await page.locator('.generation-canvas-v2-assistant__launcher').click()
  await page.getByText('乙账号的旧版会话已恢复', { exact: true }).waitFor()
  assert.deepEqual(await page.evaluate(() => ({
    opens: nativeCanvasAudit.doubaoSwitchOpens, cancelled: nativeCanvasAudit.cancelled.length,
    requests: nativeCanvasAudit.requests.length,
  })), { opens: 0, cancelled: 0, requests: 2 })

  // A user can leave the window for the entire reply. Only an actual queued
  // submission needs another account check while the window is in the background.
  await returnFromDoubao(accountA)
  await page.getByText('只属于甲账号的任务结果', { exact: true }).waitFor()
  const submitText = async text => { await input.fill(text); await send.click() }
  const requestFor = async text => (await page.waitForFunction(
    value => nativeCanvasAudit.requests.find(row => row.message === value), text,
  )).jsonValue()
  const finish = (id, text) => page.evaluate(({ id, text }) =>
    nativeCanvasFixture.emit({ type: 'result', result: { text } }, id), { id, text })
  const focus = () => page.evaluate(() => window.dispatchEvent(new Event('focus')))
  for (const [accountWhileAway, title] of [[accountA, '后台同账号'], [accountB, '后台换账号']]) {
    const queued = title + '的后续', answer = title + '的答复'
    await submitText(title)
    const firstTask = await requestFor(title)
    await submitText(queued)
    await queue.getByText(queued, { exact: true }).waitFor()
    const checkCount = await page.evaluate(key => {
      nativeCanvasAudit.deferNextModels = 'doubao'
      window.dispatchEvent(new Event('blur'))
      nativeCanvasAudit.doubaoAccount = key
      return nativeCanvasAudit.modelQueries.length
    }, accountWhileAway)
    await finish(firstTask.requestId, answer)
    await page.waitForFunction(() => nativeCanvasAudit.deferNextModels === '')
    assert.equal(await page.evaluate(() => nativeCanvasAudit.modelQueries.length), checkCount + 1)
    assert.equal(await page.evaluate(text => nativeCanvasAudit.requests.some(row => row.message === text), queued), false)
    await page.evaluate(() => nativeCanvasFixture.finishModels())
    if (accountWhileAway === accountB) {
      await page.waitForFunction(({ answer, queued }) => {
        const stored = nativeCanvasAudit.writes.at(-1)?.roles?.['canvas-native-doubao:canvas-one']?.generation
        const thread = stored?.threads.find(row => row.id === 'legacy-a')
        return thread?.messages.some(row => row.content === answer) &&
          thread.canvasQueue?.some(row => row.text === queued && row.state === 'queued' && !row.error)
      }, { answer, queued })
      await focus()
      await page.getByText('乙账号的旧版会话已恢复', { exact: true }).waitFor()
      assert.equal(await page.evaluate(text => nativeCanvasAudit.requests.some(row => row.message === text), queued), false)
      assert.equal(await queue.count(), 0)
      await returnFromDoubao(accountA)
    }
    const nextTask = await requestFor(queued)
    assert.equal(nextTask.expectedDoubaoAccount, accountA)
    assert.equal(nextTask.threadId, firstTask.threadId)
    const beforeFinal = await page.evaluate(() => nativeCanvasAudit.modelQueries.length)
    await finish(nextTask.requestId, title + '的后续已完成')
    await page.getByText(title + '的后续已完成', { exact: true }).waitFor()
    assert.equal(await queue.count(), 0)
    assert.equal(await page.evaluate(() => nativeCanvasAudit.modelQueries.length), beforeFinal)
    if (accountWhileAway === accountA) await focus()
  }
  // A visible Electron window can mount in the background without receiving
  // a blur event first. Its first return must see the current desktop account.
  await page.addInitScript(() => { Object.defineProperty(document, 'hasFocus', { configurable: true, value: () => false }) })
  await page.reload()
  await page.getByText('只属于甲账号的任务结果', { exact: true }).waitFor()
  await page.evaluate(key => {
    nativeCanvasAudit.doubaoAccount = key
    delete document.hasFocus
    window.dispatchEvent(new Event('focus'))
  }, accountB)
  await page.getByText('乙账号的旧版会话已恢复', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => nativeCanvasAudit.requests.length), 0)
  console.log('Verified taskbar account changes, same-account drafts, isolated background queues, late task results and restored legacy chats.')
})
