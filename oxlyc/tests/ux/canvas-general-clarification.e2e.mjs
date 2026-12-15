import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-native-assistant.fixture.tsx', 'canvas-general-clarification', async (page, { base }) => {
  for (const agent of ['hermes', 'workbuddy']) {
    await page.goto(base + '?receipts=1')
    if (agent === 'hermes') {
      const button = page.getByRole('button', { name: 'Hermes 模式', exact: true })
      if (await button.getAttribute('aria-pressed') !== 'true') await button.click()
    } else {
      const button = page.getByRole('button', { name: '选择本机智能体', exact: true })
      await button.click()
      const dialog = page.getByRole('dialog', { name: '选择本机智能体' })
      if (!await dialog.isVisible()) await button.click()
      await dialog.getByRole('button', { name: 'WorkBuddy', exact: true }).click()
    }
    const stream = agent === 'hermes' ? 'hermesRequests' : 'requests'
    const input = page.getByRole('textbox', { name: '画布助手输入' })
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
    const answer = question + '\n1. ' + options[0] + '\n2. ' + options[1]
    const finish = (text, stream) => page.evaluate(({ text, stream }) => {
      if (stream === 'hermesRequests') nativeCanvasFixture.finishHermes(text)
      else nativeCanvasFixture.emit({ type: 'result', result: { text } })
    }, { text, stream })
    await finish(answer, stream)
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
