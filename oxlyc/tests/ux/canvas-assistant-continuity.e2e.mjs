import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

// Production renderer and persistence. Only the desktop transport is simulated.
await withProductionFixture('tests/ux/canvas-native-assistant.fixture.tsx', 'canvas-assistant-continuity', async (page, { base }) => {
  const url = base + '?receipts=1&direct=1'
  const button = name => page.getByRole('button', { name, exact: true })
  const input = page.getByRole('textbox', { name: '画布助手输入' })
  const bubble = text => page.locator('.canvas-assistant__messages').getByText(text, { exact: true })
  const write = async text => { await input.fill(text); await button('发送').click() }
  const send = async (text, hermes = false) => {
    const key = hermes ? 'hermesRequests' : 'requests'
    const n = await page.evaluate(key => nativeCanvasAudit[key].length, key)
    await write(text)
    await page.waitForFunction(([key, n]) => nativeCanvasAudit[key].length > n, [key, n])
    return page.evaluate(key => nativeCanvasAudit[key].at(-1), key)
  }
  const answer = async (text, hermes = false) => {
    await page.evaluate(([text, hermes]) => hermes ? nativeCanvasFixture.finishHermes(text)
      : nativeCanvasFixture.emit({ type: 'result', result: { text } }), [text, hermes])
    await bubble(text).last().waitFor()
    await button('停止回复').waitFor({ state: 'hidden' })
  }
  const start = '写一首关于西湖的诗'
  const draft = '雨过西湖静，荷风拂小舟。'
  const again = '换成五言'
  const final = '柳外一舟轻，荷间半日晴。'
  page.setDefaultTimeout(10000)
  await page.goto(url)
  await bubble('Hermes 保存的原对话').waitFor()
  await button('Dopi API').click()
  const model = page.getByRole('combobox', { name: 'Dopi API 对话模型' })
  await model.selectOption({ label: 'Hermes 测试模型 B' })
  const first = await send(start)
  assert.equal(first.assetFeedback, 'independent')
  assert.deepEqual(first.directApi.history, [])
  await write(again)
  await page.getByRole('region', { name: '排队消息' }).getByText(again).waitFor()
  await page.evaluate(text => nativeCanvasFixture.emit({ type: 'result', result: { text } }), draft)
  await page.waitForFunction(() => nativeCanvasAudit.requests.length === 2)
  const second = await page.evaluate(() => nativeCanvasAudit.requests.at(-1))
  assert.deepEqual(second.directApi.history, [{ role: 'user', content: start }, { role: 'assistant', content: draft }])
  await answer(final)
  await page.reload()
  await bubble(final).waitFor()
  const third = await send('再短一点')
  assert.equal(third.threadId, first.threadId)
  assert.equal(third.assetFeedback, 'independent')
  assert.deepEqual(third.directApi.history.map(m => m.content), [start, draft, again, final])
  await answer('湖上归舟。')
  await page.evaluate(() => {
    nativeCanvasFixture.loadQueueCanvases()
    nativeCanvasFixture.selectNode('node-one')
  })
  const transfer = await send('把上面的诗写进选中的节点')
  assert.equal(transfer.chatDraft, '湖上归舟。')
  assert.deepEqual(transfer.selectedNodeIds, ['node-one'])
  assert.deepEqual(transfer.directApi.history, [])
  await answer('我还需要核对目标。')
  const change = await send('换个话题，写个关于森林的故事')
  assert.deepEqual(change.directApi.history, [])
  await page.evaluate(() => {
    const api = window.oxlycDesktop.conversations
    const save = api.write.bind(api)
    window.restoreSave = () => { api.write = save }
    api.write = async () => ({ ok: false })
  })
  await answer('森林里有只小狐狸。')
  await button('重新保存').waitFor()
  const count = await page.evaluate(() => nativeCanvasAudit.requests.length)
  await page.evaluate(() => window.restoreSave())
  await button('重新保存').click()
  await button('重新保存').waitFor({ state: 'hidden' })
  assert.equal(await page.evaluate(() => nativeCanvasAudit.requests.length), count)
  await page.reload()
  await bubble('森林里有只小狐狸。').waitFor()
  assert.deepEqual((await send('继续')).directApi.history.map(m => m.content), [change.message, '森林里有只小狐狸。'])
  await answer('狐狸走进森林。')
  console.log('PASS direct queue, restart, selected draft handoff, new topic, save failure and retry without resubmission')

  const film = await send('帮我写一段视频提示词')
  const videoDraft = '摄影机跟着狐狸穿过晨雾。'
  await answer(videoDraft)
  const revision = await send('镜头慢一点，画面不要太暗')
  assert.equal(revision.assetFeedback, 'independent')
  assert.deepEqual(revision.directApi.history.slice(-2).map(m => m.content), [film.message, videoDraft])
  assert.deepEqual(revision.selectedNodeIds ?? [], [])
  await answer('摄影机缓慢跟随狐狸，晨光透过雾气。')
  console.log('PASS video prompt revision retains text without targeting the selected node')

  // A matching model name on another service is not the same conversation.
  await page.evaluate(() => {
    const api = window.oxlycDesktop.roleProfiles
    const read = api.canvasTextApi.bind(api)
    api.canvasTextApi = async preferred => {
      const result = await read(preferred)
      result.choices.push({ vendorKey: 'fixture-other', modelKey: 'hermes-b', label: '第二个 API 服务', available: true })
      return result
    }
    window.dispatchEvent(new Event('oxlyc-model-catalog-changed'))
  })
  await model.selectOption({ label: '第二个 API 服务' })
  const separated = await send('再短一点')
  assert.equal(separated.directApi.vendorKey, 'fixture-other')
  assert.deepEqual(separated.directApi.history, [])
  assert.equal(separated.chatDraft, undefined)
  await answer('请告诉我要缩短的内容。')
  await model.selectOption({ label: 'Hermes 测试模型 B' })
  const back = await send('写一首关于山风的诗')
  assert.equal(back.directApi.vendorKey, 'fixture-api')
  assert.deepEqual(back.directApi.history, [])
  await answer('山风吹落晚霞。')
  console.log('PASS same model name on a different API vendor does not replay history in either direction')

  await page.locator('.canvas-assistant__hermes-mode', { hasText: 'Hermes' }).click()
  await bubble('Hermes 保存的原对话').waitFor()
  await send('写一首诗', true)
  await write('把上面的诗写进选中的节点')
  const queued = page.getByRole('region', { name: '排队消息' })
  await queued.waitFor()
  await page.evaluate(() => {
    nativeCanvasFixture.emitHermes({ type: 'result', result: { text: '未完整的草稿', finishReason: 'length' } })
    nativeCanvasFixture.emitHermes({ type: 'done', reason: 'finished' })
  })
  await page.getByText(/回复达到长度上限/).waitFor()
  await queued.locator('[data-state="held"]').waitFor()
  assert.equal(await page.evaluate(() => nativeCanvasAudit.hermesRequests.length), 1)
  await page.reload()
  await queued.locator('[data-state="held"]').waitFor()
  assert.equal(await page.evaluate(() => nativeCanvasAudit.hermesRequests.length), 0)
  console.log('PASS truncated draft holds queued writes across reload')

  await page.evaluate(() => {
    window.oldConversations = sessionStorage.getItem('receipt-conversations')
    sessionStorage.setItem('original-conversations', window.oldConversations)
    sessionStorage.setItem('receipt-conversations', 'unreadable fixture')
  })
  await page.reload()
  await button('重新读取').waitFor()
  assert.equal(await page.evaluate(() => nativeCanvasAudit.writes.length), 0)
  await page.evaluate(() => sessionStorage.setItem('receipt-conversations', sessionStorage.getItem('original-conversations')))
  await button('重新读取').click()
  await button('重新读取').waitFor({ state: 'hidden' })
  await bubble('未完整的草稿').waitFor()
  assert.equal(await page.evaluate(() => nativeCanvasAudit.hermesRequests.length), 0)
  console.log('PASS failed read blocks empty saves and retries only storage')

  for (const mode of ['hermes', 'workbuddy', 'qoder', 'codex', 'gemini', 'doubao', 'doubaocli', 'trae', 'traedesktop', 'minimax', 'zcode']) {
    const hermes = mode === 'hermes'
    await page.evaluate(mode => {
      sessionStorage.clear()
      localStorage.setItem('oxlyc:canvas-assistant:v1:' + JSON.stringify(['native-fixture', 'canvas-one']),
        JSON.stringify(mode === 'hermes' ? { mode } : { mode: 'native', agent: mode }))
    }, mode)
    await page.reload()
    await input.waitFor()
    await page.evaluate(() => {
      nativeCanvasFixture.loadQueueCanvases()
      nativeCanvasFixture.selectNode('node-one')
    })
    const a = await send(start, hermes)
    assert.equal(a.assetFeedback, 'independent', mode)
    assert.equal(a.canvasSelectionIds, undefined)
    assert.ok(!a.selectedNodeIds?.length)
    if (!hermes) assert.equal(a.agent, mode)
    await answer(draft, hermes)
    const b = await send('再短一点', hermes)
    assert.equal(b.assetFeedback, 'independent', mode)
    assert.equal(b.message ?? b.prompt, '再短一点')
    assert.equal(b.sessionKey ?? b.threadId, a.sessionKey ?? a.threadId)
    assert.deepEqual(hermes ? JSON.parse(b.crewInput.text) : b.recoveryDialogue, [{ user: start, assistant: draft }])
    await answer(final, hermes)
    const c = await send('读取选中的节点', hermes)
    assert.deepEqual(c.canvasSelectionIds ?? c.selectedNodeIds, ['node-one'], mode)
    assert.ok(!c.crewInput && !c.recoveryDialogue && !c.chatDraft)
    await answer('已查看节点。', hermes)
    await button('新对话').click()
    const d = await send('你好呀', hermes)
    assert.equal(d.assetFeedback, 'independent', mode)
    assert.notEqual(d.sessionKey ?? d.threadId, a.sessionKey ?? a.threadId)
    assert.ok(!d.crewInput && !d.recoveryDialogue)
    await answer('你好。', hermes)
    console.log('PASS ' + mode + ' · chat, follow-up, selection and new thread')
  }
  await page.clock.install()
  await send('写一首诗')
  const size = await page.evaluate(() => nativeCanvasAudit.requests.length)
  await page.clock.fastForward(121000)
  const waiting = page.getByText(/两分钟没有新内容/)
  await waiting.waitFor()
  await page.evaluate(() => nativeCanvasFixture.emit({ type: 'content-delta', delta: '春天' }))
  await waiting.waitFor({ state: 'hidden' })
  assert.equal(await page.evaluate(() => nativeCanvasAudit.requests.length), size)
  await answer('春天来了。')
  console.log('PASS silent stream notice clears on progress without retry')
})
