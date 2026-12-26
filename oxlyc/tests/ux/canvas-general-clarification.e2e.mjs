import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-native-assistant.fixture.tsx', 'canvas-general-clarification', async (page, { base }) => {
  const input = page.getByRole('textbox', { name: '画布助手输入' })
  const finish = (text, stream) => page.evaluate(({ text, stream }) => {
    if (stream === 'hermesRequests') nativeCanvasFixture.finishHermes(text)
    else nativeCanvasFixture.emit({ type: 'result', result: { text } })
  }, { text, stream })
  async function open(agent) {
    await page.goto(base + (agent === 'direct' ? '?receipts=1&direct=1' : '?receipts=1'))
    await input.waitFor()
    if (agent === 'direct') {
      await page.getByRole('button', { name: 'Dopi API', exact: true }).click()
      await page.getByRole('combobox', { name: 'Dopi API 对话模型' }).selectOption({ label: 'Hermes 测试模型 B' })
    } else if (agent === 'hermes') {
      const button = page.getByRole('button', { name: 'Hermes 模式', exact: true })
      if (await button.getAttribute('aria-pressed') !== 'true') await button.click()
    } else {
      const button = page.getByRole('button', { name: '选择本机智能体', exact: true })
      await button.click()
      const dialog = page.getByRole('dialog', { name: '选择本机智能体' })
      if (!await dialog.isVisible()) await button.click()
      await dialog.getByRole('button', { name: 'WorkBuddy', exact: true }).click()
    }
    return agent === 'hermes' ? 'hermesRequests' : 'requests'
  }

  for (const agent of ['hermes', 'workbuddy', 'direct']) {
    const stream = await open(agent)
    await page.evaluate(() => nativeCanvasFixture.seedCanvas([
      { id: 'hero', title: '男主', kind: 'image', categoryId: 'cast', position: { x: 0, y: 0 }, prompt: '男主穿着深色大衣。' },
    ], []))
    const complaints = ['这个聊天框不好看', '这个按钮太丑了', '“优化提示词”这个按钮是干嘛的？', '我对你的回答不满意']
    for (const [i, text] of complaints.entries()) {
      if (i === 2) await page.evaluate(() => nativeCanvasFixture.selectNode('hero'))
      await input.fill(text)
      await page.getByRole('button', { name: '发送', exact: true }).click()
      await page.waitForFunction(([key, count]) => nativeCanvasAudit[key].length === count, [stream, i + 1], { timeout: 7000 })
      const request = await page.evaluate(key => nativeCanvasAudit[key].at(-1), stream)
      assert.equal(request.message ?? request.prompt, text)
      assert.notEqual(request.assetFeedback, 'directions')
      assert.equal(request.promptEdit, undefined)
      assert.doesNotMatch(request.assetReference ?? request.canvasTurnContext ?? '', /男主穿着深色大衣/u)
      if (agent === 'direct') assert.equal(request.directApi.modelKey, 'hermes-b')
      const prose = ['我理解你说的是聊天框。', '你想要图标还是文字？', '这个按钮用于调整提示词。', '你希望怎么调整？\n1. 缩短篇幅\n2. 补充细节'][i]
      await finish(prose, stream)
      await page.locator('.canvas-assistant__messages').getByText(prose.split('\n')[0], { exact: true }).waitFor({ timeout: 5000 })
      await page.getByRole('button', { name: '停止回复', exact: true }).waitFor({ state: 'hidden' })
      assert.equal(await page.locator('.canvas-chat__question-options').count(), 0, agent + ' · ' + text)
    }
    assert.equal(await page.evaluate(() => nativeCanvasAudit.approvals.length), 0)
    await page.evaluate(() => sessionStorage.clear())
    console.log('PASS ' + agent + ' · complaints and plain-text questions stay in conversation')
  }

  for (const agent of ['hermes', 'workbuddy', 'direct']) {
    const stream = await open(agent)
    const request = agent === 'hermes' ? '帮我整理一下开场的分镜' : '这个片头需要更有悬念，给我方向'
    const question = agent === 'hermes' ? '你希望怎么整理开场分镜？' : '你更喜欢哪种叙事方向？'
    const options = agent === 'hermes' ? ['按剧情时间排列', '按拍摄地点分组'] : ['先听到声音，再看见人物', '先看见空房间，再揭示来客']
    await input.fill(request)
    await page.getByRole('button', { name: '发送', exact: true }).click()
    await page.waitForFunction(key => nativeCanvasAudit[key].length === 1, stream)
    if (agent === 'hermes') {
      await input.fill('稍后列出现有分类')
      await input.press('Enter')
      await page.getByRole('region', { name: '排队消息', exact: true }).getByText('稍后列出现有分类').waitFor()
    }
    await page.evaluate(({ stream, question, options }) => {
      const emit = stream === 'hermesRequests' ? nativeCanvasFixture.emitHermes : nativeCanvasFixture.emit
      emit({ type: 'canvas-activity', activity: { id: 'ask', kind: 'question', toolName: 'oxlyc_ask_user',
        label: '等待你的选择', status: 'done', question: { id: 'ask', prompt: question,
          options: options.map((label, i) => ({ id: 'option-' + i, label, value: label })) } } })
    }, { stream, question, options })
    await finish('选好后我会按你的要求继续。', stream)
    const card = page.getByRole('region', { name: question, exact: true })
    await card.getByRole('button', { name: options[1], exact: true }).waitFor()
    assert.equal(await page.evaluate(key => nativeCanvasAudit[key].length, stream), 1)
    assert.equal(await page.evaluate(() => nativeCanvasAudit.approvals.length), 0)
    await card.getByRole('button', { name: '自己补充' }).click()
    assert.equal(await input.evaluate(el => el === document.activeElement), true)
    if (agent === 'hermes') await card.getByRole('button', { name: options[1], exact: true }).click()
    else {
      await input.fill('保留空房间，把来客改成猫')
      await page.getByRole('button', { name: '发送', exact: true }).click()
    }
    await page.waitForFunction(key => nativeCanvasAudit[key].length === 2, stream)
    const next = await page.evaluate(key => nativeCanvasAudit[key][1], stream)
    const context = next.canvasTurnContext ?? JSON.stringify(next.clarification)
    assert.ok(context?.includes(request) && context.includes(question), agent + ' lost the clarification context')
    assert.ok((next.prompt ?? next.message).includes(agent === 'hermes' ? options[1] : '把来客改成猫'))
    await finish('已按选择给出方案。', stream)
    await page.getByText('已按选择给出方案。', { exact: true }).waitFor()
    if (agent === 'hermes') {
      await page.waitForFunction(key => nativeCanvasAudit[key].length === 3, stream)
      assert.equal(await page.evaluate(() => nativeCanvasAudit.hermesRequests[2].prompt), '稍后列出现有分类')
      await finish('分类已列出。', stream)
    }
    await page.evaluate(() => sessionStorage.clear())
  }
})
