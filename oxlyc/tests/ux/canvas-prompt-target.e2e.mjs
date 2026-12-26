import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'
import { legacyPromptSourceThread } from './helpers/legacyPromptSourceThread.mjs'

await withProductionFixture('tests/ux/canvas-native-assistant.fixture.tsx', 'canvas-prompt-target', async (page, { base }) => {
  const lighting = '洗手间的灯光太亮了，压暗，保留冷暖对比'
  await page.goto(base)
  async function open(agent, saved) {
    if (saved) await page.evaluate(value => sessionStorage.setItem('receipt-conversations', JSON.stringify(value)), saved)
    await page.goto(saved ? base + '?receipts=1' : base)
    await page.evaluate(() => {
      const card = { id: 'night-restroom', category: 'scene', name: '宴会厅洗手间（夜）',
        canonicalName: '宴会厅洗手间', sourceName: '宴会厅洗手间', archived: false, prompt: '资产原词：亮白色大理石洗手台。' }
      window.oxlycDesktop.dramaAssets = {
        read: async () => ({ revision: 1, document: { library: { assets: [card] }, generation: {} } }),
        write: async () => { throw new Error('A rewrite draft must not write to the library') },
      }
      nativeCanvasFixture.seedCanvas([
        { id: 'shot-one', kind: 'video', title: '帘内', prompt: '第一镜原词：洗手间的幕帘。', position: { x: 0, y: 0 } },
        { id: 'shot-two', kind: 'video', title: '镜前', prompt: '第二镜原词：洗手间的镜面。', position: { x: 100, y: 0 } },
      ], [])
      nativeCanvasFixture.selectNode('shot-two')
    })
    if (agent === 'workbuddy') {
      const picker = page.getByRole('button', { name: '选择本机智能体', exact: true })
      await picker.click()
      if (!await page.getByRole('dialog', { name: '选择本机智能体' }).isVisible()) await picker.click()
      await page.getByRole('dialog', { name: '选择本机智能体' }).getByRole('button', { name: 'WorkBuddy', exact: true }).click()
    } else {
      const hermes = page.getByRole('button', { name: 'Hermes 模式', exact: true })
      if (await hermes.getAttribute('aria-pressed') !== 'true') await hermes.click()
    }
  }
  for (const agent of ['hermes', 'workbuddy']) {
    await open(agent, legacyPromptSourceThread(agent, lighting, [['shot-one', '帘内'], ['shot-two', '镜前']]))
    const send = async text => {
      await page.getByRole('textbox', { name: '画布助手输入' }).fill(text)
      await page.getByRole('button', { name: '发送', exact: true }).click()
    }
    const current = page.locator('.canvas-assistant__messages').getByRole('region', { name: '你想改哪一处的提示词？' }).last()
    await current.getByRole('button', { name: '视频节点 · 镜前', exact: true }).waitFor()
    await current.getByRole('button', { name: '视频节点 · 帘内', exact: true }).waitFor()
    assert.deepEqual(await page.evaluate(() => [nativeCanvasAudit.reservations.length, nativeCanvasAudit.requests.length,
      nativeCanvasAudit.hermesRequests.length, nativeCanvasAudit.approvals.length]), [0, 0, 0, 0])
    const library = agent === 'hermes'
    await current.getByRole('button', { name: library ? '全剧资产库的资产提示词' : '视频节点 · 帘内', exact: true }).click()
    const stream = library ? 'hermesRequests' : 'requests'
    await page.waitForFunction(key => nativeCanvasAudit[key].length === 1, stream)
    const request = await page.evaluate(key => nativeCanvasAudit[key][0], stream)
    assert.match(request.message ?? request.prompt, /保留冷暖对比/u, 'choosing a source must preserve the authored instruction')
    const context = request.canvasTurnContext?.split('\n\n').find(chunk => chunk.startsWith('{'))
    const canvas = context && JSON.parse(context)
    const reference = request.assetReference ?? canvas?.assetReference
    assert.equal(request.assetFeedback, library ? 'cardDraft' : 'prompt')
    if (library) assert.equal(request.assetFeedbackCardId, 'night-restroom')
    assert.deepEqual(request.selectedNodeIds ?? canvas?.selectedNodeIds, library ? [] : ['shot-one'])
    assert.match(reference, /压暗/u)
    assert.match(reference, /冷暖对比/u)
    assert.match(reference, library ? /资产原词/u : /第一镜原词/u)
    assert.doesNotMatch(reference, /第二镜原词/u, 'an unrelated selection must not supply the source text')
    await page.evaluate(key => {
      if (key === 'hermesRequests') nativeCanvasFixture.finishHermes('提示词草稿')
      else nativeCanvasFixture.emit({ type: 'result', result: { text: '提示词草稿' } })
    }, stream)
    await page.getByText('提示词草稿', { exact: true }).waitFor()
    assert.deepEqual(await page.evaluate(() => nativeCanvasFixture.canvasState().nodes.map(n => n.prompt)), ['第一镜原词：洗手间的幕帘。', '第二镜原词：洗手间的镜面。'])
    await open(agent)
    for (const [i, text] of [lighting, '提示词重新写', '请把玄关的资产提示词重写后贴给我'].entries()) {
      await send(text)
      await page.waitForFunction(([key, n]) => nativeCanvasAudit[key].length === n, [stream, i + 1], { timeout: 8000 })
      const draft = await page.evaluate(key => nativeCanvasAudit[key].at(-1), stream)
      assert.ok((draft.message ?? draft.prompt).includes(text))
      assert.equal(draft.assetFeedback, 'readOnly', agent + ' · ' + text)
      assert.equal(draft.assetFeedbackCardId, undefined)
      assert.equal(draft.promptEdit, undefined)
      await page.evaluate(key => {
        if (key === 'hermesRequests') nativeCanvasFixture.finishHermes('请补充需要调整的原词。')
        else nativeCanvasFixture.emit({ type: 'result', result: { text: '请补充需要调整的原词。' } })
      }, stream)
      await page.getByRole('button', { name: '停止回复', exact: true }).waitFor({ state: 'hidden' })
      assert.equal(await page.locator('.canvas-chat__question-options').count(), 0)
    }
    assert.equal(await page.evaluate(() => nativeCanvasAudit.approvals.length), 0)
    await page.evaluate(() => sessionStorage.clear())
  }
  for (const client of ['hermesRequests', 'requests']) {
    await page.goto(base + '?receipts=1')
    if (client === 'requests') {
      const picker = page.getByRole('button', { name: '选择本机智能体', exact: true })
      await picker.click()
      const dialog = page.getByRole('dialog', { name: '选择本机智能体' })
      if (!await dialog.isVisible()) await picker.click()
      await dialog.getByRole('button', { name: 'WorkBuddy', exact: true }).click()
    } else {
      const toggle = page.getByRole('button', { name: 'Hermes 模式', exact: true })
      if (await toggle.getAttribute('aria-pressed') !== 'true') await toggle.click()
    }
    const input = page.getByRole('textbox', { name: '画布助手输入' })
    await input.waitFor()
    await page.evaluate(() => {
      nativeCanvasFixture.seedCanvas([
        { id: 'a', title: '候车厅', prompt: '本组20秒，4镜。列车进站。', kind: 'video', position: { x: 0, y: 0 } },
        { id: 'b', title: '不要修改', prompt: '另一段原词', kind: 'video', position: { x: 50, y: 0 } },
      ], [])
      nativeCanvasFixture.selectNode('b')
      nativeCanvasFixture.connectPromptNode('a')
    })
    const send = async (text, count) => {
      await input.fill(text)
      await page.getByRole('button', { name: '发送', exact: true }).click()
      await page.waitForFunction(([key, n]) => nativeCanvasAudit[key].length === n, [client, count], { timeout: 8000 })
      return page.evaluate(key => nativeCanvasAudit[key].at(-1), client)
    }
    const finish = async text => {
      await page.evaluate(([key, text]) => {
        if (key === 'hermesRequests') nativeCanvasFixture.finishHermes(text)
        else nativeCanvasFixture.emit({ type: 'result', result: { text } })
      }, [client, text])
      await page.getByRole('button', { name: '停止回复', exact: true }).waitFor({ state: 'hidden' })
    }
    const original = '这个提示词改一下，增加两个镜头。车到站后仰拍站牌，最后延长时钟特写。整体再加 10 秒。'
    const draft = await send(original, 1)
    assert.equal(draft.message ?? draft.prompt, original)
    assert.equal(draft.assetFeedback, 'prompt')
    assert.match(draft.assetReference ?? draft.canvasTurnContext, /列车进站/u)
    assert.doesNotMatch(draft.assetReference ?? draft.canvasTurnContext, /另一段原词/u)
    await finish('已给出本组30秒6镜的草稿。')
    const apply = await send('你直接填里去行吗？', 2)
    assert.deepEqual(apply.promptEdit, { nodeId: 'a', request: original })
    assert.equal(apply.assetFeedback, undefined)
    await finish('已写回候车厅。')
    const recall = await send('我之前的原话是啥？把聊天记录找出来', 3)
    assert.equal(recall.assetFeedback, 'history')
    assert.match(recall.assetReference ?? recall.canvasTurnContext, /车到站后仰拍站牌/u)
    assert.equal(recall.promptEdit, undefined)
    await finish('已列出记录。')
    const next = await send('现在帮我看一下画布的布局。', 4)
    assert.equal(next.promptEdit, undefined)
    // Cold native sessions can replay authored dialogue. It must not become this turn's edit or media source.
    const { recoveryDialogue, ...currentTurn } = next
    assert.doesNotMatch(JSON.stringify(currentTurn), /车到站后仰拍站牌|本组20秒/u)
    assert.doesNotMatch(JSON.stringify(recoveryDialogue ?? []), /本组20秒|另一段原词/u)
    await finish('布局正常。')
    await page.evaluate(() => sessionStorage.clear())
  }
  console.log('Verified restored source choices, model-led clarification of ambiguous or missing drafts, and explicit prompt edits.')
})
