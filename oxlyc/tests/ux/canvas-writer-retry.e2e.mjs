import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-native-assistant.fixture.tsx', 'canvas-writer-retry', async (page, { base }) => {
  await page.goto(base + '?receipts')
  await page.getByText('Hermes 保存的原对话', { exact: true }).waitFor()
  const picker = page.getByRole('button', { name: '选择本机智能体', exact: true })
  await picker.click()
  await picker.click()
  await page.getByRole('dialog', { name: '选择本机智能体' }).getByRole('button', { name: 'Codex', exact: true }).click()

  await page.evaluate(() => {
    nativeCanvasFixture.loadQueueCanvases()
    nativeCanvasFixture.selectNode('node-one')
  })
  await page.getByRole('button', { name: 'Skill', exact: true }).click()
  await page.getByRole('radio', { name: /文字整理/ }).click()
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '添加文件', exact: true }).click()
  await (await chooser).setFiles({ name: '剧本.txt', mimeType: 'text/plain', buffer: Buffer.from('第一场') })
  await page.locator('.canvas-assistant__composer').getByText('剧本.txt', { exact: true }).waitFor()
  const input = page.getByRole('textbox', { name: '画布助手输入' })
  const question = '请读取这个剧本'
  await input.fill(question)
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await page.waitForFunction(() => nativeCanvasAudit.requests.length === 1)

  const retry = page.getByRole('button', { name: '在当前对话重试', exact: true })
  const messages = page.locator('.canvas-assistant__messages')
  const questionBubbles = messages.locator('[data-role="user"]').filter({ hasText: question })
  const fail = message => page.evaluate(message => nativeCanvasFixture.emit({ type: 'error', message }), message)
  await fail('Codex：Codex：无法恢复原生会话，原记录已保留；请重试或新建对话。Codex：Codex：thread 00000000-1111-2222-3333-444444444444 already has an active writer')
  await retry.waitFor()
  assert.equal(await messages.getByText(/active writer/).count(), 0)
  await page.evaluate(() => nativeCanvasFixture.selectNode(null))
  await input.fill('保留这个草稿')
  await retry.evaluate(button => { button.click(); button.click() })
  await page.waitForFunction(() => nativeCanvasAudit.requests.length >= 2)
  await fail('Codex：原生会话中的上一轮仍在执行。请等它结束后再发送本条消息。')
  await retry.waitFor()
  assert.equal(await questionBubbles.count(), 1)
  assert.equal(await retry.count(), 1)

  await retry.click()
  await page.waitForFunction(() => nativeCanvasAudit.requests.length >= 3)
  await page.evaluate(() => nativeCanvasFixture.emit({ type: 'result', result: { text: '已读到第一场。' } }))
  await messages.getByText('已读到第一场。', { exact: true }).waitFor()
  assert.equal(await questionBubbles.count(), 1)
  assert.equal(await retry.count(), 0)
  assert.equal(await input.inputValue(), '保留这个草稿')
  const requests = await page.evaluate(() => nativeCanvasAudit.requests)
  assert.equal(requests.length, 3)
  assert.deepEqual(requests[0].selectedNodeIds, ['node-one'])
  assert.deepEqual(requests[0].skillIds, ['builtin-text'])
  assert.equal(requests[0].attachments[0].fileName, '剧本.txt')
  for (const attempt of requests.slice(1)) {
    for (const field of ['message', 'projectId', 'canvasId', 'threadId', 'selectedNodeIds', 'skillIds', 'attachments']) {
      assert.deepEqual(attempt[field], requests[0][field], field)
    }
  }
  console.log('Verified same-chat retry, double click, repeated conflict, preserved inputs, and final reply.')
})
