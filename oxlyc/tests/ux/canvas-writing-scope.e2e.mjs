/* global nativeCanvasAudit, nativeCanvasFixture */
import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-native-assistant.fixture.tsx', 'canvas-writing-scope', async (page, { base }) => {
  page.setDefaultTimeout(7500)
  const input = page.getByRole('textbox', { name: '画布助手输入' })
  const button = name => page.getByRole('button', { name, exact: true })
  for (const agent of ['hermes', 'workbuddy']) {
    const key = agent === 'hermes' ? 'hermesRequests' : 'requests'
    await page.goto(base + '?attachments=1')
    await input.waitFor()
    if (agent === 'workbuddy') {
      const picker = button('选择本机智能体')
      await picker.click()
      const dialog = page.getByRole('dialog', { name: '选择本机智能体' })
      if (!await dialog.isVisible()) await picker.click()
      await dialog.getByRole('button', { name: 'WorkBuddy', exact: true }).click()
    } else if (await button('Hermes 模式').getAttribute('aria-pressed') !== 'true') await button('Hermes 模式').click()
    await page.evaluate(() => {
      nativeCanvasFixture.seedCanvas([
        { id: 'img', kind: 'image', title: '画册', prompt: '旧图的文字', position: { x: 0, y: 0 } },
        { id: 'vid', kind: 'video', title: '月台', prompt: '列车正在出站', position: { x: 500, y: 0 } },
      ], [])
      nativeCanvasFixture.selectNode('vid')
      nativeCanvasFixture.connectPromptNode('img')
    })

    async function send(text, reply = '本轮回答。') {
      const n = await page.evaluate(key => nativeCanvasAudit[key].length, key)
      await input.fill(text)
      await button('发送').click()
      await page.waitForFunction(([key, n]) => nativeCanvasAudit[key].length === n + 1, [key, n])
      const row = await page.evaluate(key => nativeCanvasAudit[key].at(-1), key)
      assert.equal(row.message ?? row.prompt, text)
      await page.evaluate(([key, reply]) => {
        if (key === 'hermesRequests') nativeCanvasFixture.finishHermes(reply)
        else nativeCanvasFixture.emit({ type: 'result', result: { text: reply } })
      }, [key, reply])
      await button('停止回复').waitFor({ state: 'hidden' })
      return row
    }

    const poem = '云河归客借星槎，\n一夜清霜满树花。'
    const writing = await send('帮我写首诗', poem)
    assert.equal(writing.assetFeedback, 'independent')
    assert.doesNotMatch(JSON.stringify(writing), /旧图的文字|列车正在出站|月台|画册/u)
    const reuse = await send('把上面这首诗写进选中的节点')
    assert.notEqual(reuse.assetFeedback, 'independent')
    assert.match(JSON.stringify(reuse), /云河归客借星槎/u)
    assert.match(JSON.stringify(reuse), /vid/u)
    const revise = await send('修改选中的节点的提示词，把衣服改成红色，不生成图片')
    assert.equal(revise.promptEdit?.nodeId, 'vid')
    assert.doesNotMatch(JSON.stringify(revise), /云河归客借星槎/u)
    const read = await send('根据选中节点写首诗，不要改动画布')
    assert.equal(read.assetFeedback, 'readOnly')
    assert.match(JSON.stringify(read), /vid/u)
    assert.ok(!read.promptEdit && !read.assetFeedbackCardId)
    for (const text of ['如何修改资产卡小雨的提示词？', '翻译成英文：“修改资产卡小雨的提示词”', '帮我润色提示词：月白风清']) {
      const row = await send(text)
      assert.equal(row.assetFeedback, 'independent')
      assert.ok(!row.promptEdit && !row.assetFeedbackCardId && !row.canvasTurnContext)
    }
    const named = await send('把画册节点的提示词改成蓝衣')
    assert.equal(named.promptEdit?.nodeId, 'img')
    console.log('PASS', agent, 'writing, draft reuse, selected and named edits, read-only project context, translation')
  }
})
