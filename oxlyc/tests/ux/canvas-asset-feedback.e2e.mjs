import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-native-assistant.fixture.tsx', 'canvas-asset-feedback', async (page, { base }) => {
  const prompt = '十八世纪法国，修道院门厅。少女穿亚麻礼服。古装悬疑电影，克制的烛光。'
  const original = '该版实际用词：旧石墙，浅金色长裙，柔和侧光。'
  for (const agent of ['workbuddy', 'hermes']) {
    await page.goto(base + '?receipts=1')
    await page.evaluate(([prompt, original]) => nativeCanvasFixture.seedCanvas([
      { id: 'hero-v3', title: '妮刻娅-3', kind: 'image', categoryId: 'cast', position: { x: 0, y: 0 }, prompt,
        result: { id: 'photo-v3', type: 'image', createdAt: 1, provenance: { timestamp: 1, prompt: original } } },
      { id: 'other', title: '无关人物', kind: 'image', prompt: '无关节点原词，不应作为当前版本', position: { x: 0, y: 60 } },
    ], []), [prompt, original])
    if (agent === 'workbuddy') {
      const picker = page.getByRole('button', { name: '选择本机智能体', exact: true })
      await picker.click()
      await picker.click()
      await page.getByRole('dialog', { name: '选择本机智能体' }).getByRole('button', { name: 'WorkBuddy', exact: true }).click()
    } else if (await page.getByRole('button', { name: 'Hermes 模式', exact: true }).getAttribute('aria-pressed') !== 'true') {
      await page.getByRole('button', { name: 'Hermes 模式', exact: true }).click()
    }
    const input = page.getByRole('textbox', { name: '画布助手输入' })
    const send = async text => { await input.fill(text); await page.getByRole('button', { name: '发送', exact: true }).click() }
    await send('妮刻娅太丑了，而且我要得是真人电影')
    const requests = agent === 'workbuddy' ? 'requests' : 'hermesRequests'
    await page.waitForFunction(key => nativeCanvasAudit[key].length === 1, requests, { timeout: 10000 }).catch(async error => {
      throw new Error(agent + ': ' + await page.locator('body').innerText(), { cause: error })
    })
    const first = await page.evaluate(key => nativeCanvasAudit[key][0], requests)
    assert.equal(first.assetFeedback, 'directions')
    assert.ok((first.message || first.prompt).includes(prompt))
    assert.ok((first.message || first.prompt).includes(original))
    await page.getByRole('note', { name: '已读取原提示词' }).waitFor()
    if (agent === 'workbuddy') {
      assert.equal(first.agent, 'workbuddy')
      const question = { id: 'beauty', prompt: '保留十八世纪亚麻礼服，你想要哪种眼神？', options: [
        { id: 'a', label: '沉静，目光收敛', value: '眼神沉静，沿用烛光和原服饰。' },
        { id: 'b', label: '明快，眉眼舒展', value: '眉眼舒展，表情更灵动。' },
      ] }
      await page.evaluate(question => {
        nativeCanvasFixture.emit({ type: 'canvas-activity', activity: { id: 'ask', kind: 'question', question, status: 'done', label: '选择方向', toolName: 'oxlyc_ask_user' } })
        nativeCanvasFixture.emit({ type: 'result', result: { text: '原词的十八世纪法国、亚麻礼服和烛光确定了时代与摄影质感。' } })
      }, question)
      await page.getByRole('button', { name: '沉静，目光收敛' }).click()
    } else {
      await page.evaluate(() => nativeCanvasFixture.finishHermes('先沿用原词中的法国时代背景。'))
      const card = page.getByRole('region', { name: '「妮刻娅-3」更接近哪种感觉？' })
      await card.getByRole('button', { name: '自己补充' }).click()
      await send('保留礼服，眼神更坚定，别磨皮。')
    }
    await page.waitForFunction(key => nativeCanvasAudit[key].length === 2, requests)
    const second = await page.evaluate(key => nativeCanvasAudit[key][1], requests)
    assert.equal(second.assetFeedback, 'prompt')
    assert.ok((second.message || second.prompt).includes(prompt))
    await page.evaluate(() => sessionStorage.clear())
  }
  console.log('Verified WorkBuddy and Hermes read the original and version prompts, choice and free-text answers stay in prompt-only mode.')
})
