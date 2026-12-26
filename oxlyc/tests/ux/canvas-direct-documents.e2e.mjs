import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-native-assistant.fixture.tsx', 'canvas-direct-documents', async (page, { base }) => {
  await page.goto(base + '?direct=1&attachments=1&receipts=1')
  await page.getByText('Hermes 保存的原对话', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Dopi API', exact: true }).click()
  await page.getByRole('combobox', { name: 'Dopi API 对话模型' }).selectOption({ label: 'Hermes 测试模型 B' })
  await page.waitForFunction(() => document.querySelector('select[aria-label="Dopi API 对话模型"]')?.value.includes('hermes-b'))
  const input = page.getByRole('textbox', { name: '画布助手输入' })
  let sent = 0
  async function send(text) {
    if (text) await input.fill(text)
    await page.getByRole('button', { name: '发送', exact: true }).click()
    await page.waitForFunction(n => nativeCanvasAudit.requests.length === n, ++sent, { timeout: 5000 })
    const request = await page.evaluate(() => nativeCanvasAudit.requests.at(-1))
    assert.doesNotMatch(JSON.stringify(request), /private-receipt-|Hermes 保存的原对话/)
    return request
  }
  async function finish(text, activities = []) {
    await page.evaluate(({ text, activities }) => {
      for (const activity of activities) nativeCanvasFixture.emit({ type: 'canvas-activity', activity })
      nativeCanvasFixture.emit({ type: 'result', result: { text } })
    }, { text, activities })
    await page.getByText(text, { exact: true }).waitFor({ timeout: 5000 })
  }

  // The desktop bridge is mocked. Exercise the real composer, scope resolution and outgoing API request.
  const names = ['猎手_奇幻冒险开发方案_含设计参考图.docx', '猎手-The Hunter.docx']
  const summary = '第一份是开发方案，第二份是原始 57 场剧本。'
  async function uploadThenAnalyze() {
    const count = await page.evaluate(() => nativeCanvasAudit.uploaded.length)
    const opening = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: '添加文件', exact: true }).click()
    await (await opening).setFiles(names.map(name => ({
      name, mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: Buffer.from(name),
    })))
    await page.waitForFunction(n => nativeCanvasAudit.uploaded.length === n, count + names.length)
    const initial = await send()
    assert.equal(initial.message, '请查看这些附件。')
    assert.deepEqual(initial.attachments.map(a => a.fileName), names)
    assert.deepEqual(initial.directApi.history, [])
    assert.equal(initial.priorDocuments, undefined)
    await finish(summary, names.map((name, index) => ({
      id: 'read-' + index, label: '读取附件', toolName: 'oxlyc_read_chat_attachment', status: 'done',
      message: 'private-receipt-' + name,
    })))
    return send('现在开始拆资产')
  }

  const breakdown = await uploadThenAnalyze()
  await finish('当前项目还没有剧本正文，资产拆解尚未启动。', [
    { id: 'start', label: '拆解资产', toolName: 'oxlyc_drama_analysis', status: 'error', message: '当前项目的剧本正文为空。' },
  ])
  const correction = '我刚才不是给你剧本了吗？'
  const reminder = await send(correction)
  await finish('我这边当前能看到的对话里没有刚才的剧本。')
  const recall = await send('你现在你现在有多少多长的上下文啊，你知道吗？为什么咱俩说完话你就忘了呢？你现在最远最早的记录，你能看到哪儿？')
  await finish('已核对当前对话。')
  await page.getByRole('button', { name: '停止回复' }).waitFor({ state: 'hidden' })
  await page.reload()
  await page.getByText('已核对当前对话。', { exact: true }).waitFor({ timeout: 7000 })
  sent = 0
  const resumed = await send('用第二份拆资产')
  assert.equal(resumed.threadId, breakdown.threadId)
  assert.ok(resumed.directApi.history.some(row => row.content === correction))
  await finish('已恢复原对话。')

  // A source clarification does not have a task ID yet. Its ordinal refers to the same upload order.
  await page.getByRole('button', { name: '新对话', exact: true }).click()
  const second = await uploadThenAnalyze()
  assert.notEqual(second.threadId, breakdown.threadId)
  const question = '这次拆哪一份剧本？第一份是开发方案，第二份是电影剧本。'
  await finish(question, [{ id: 'sources', label: '拆解资产', toolName: 'oxlyc_drama_analysis', status: 'done' }])
  const choice = await send('第二份')
  await finish('已选第二份。')

  for (const request of [breakdown, reminder, resumed, second, choice]) {
    assert.deepEqual(request.priorDocuments?.map(file => file.fileName), names, request.message)
    assert.equal(request.attachments, undefined)
  }
  for (const request of [breakdown, reminder, resumed, second]) {
    assert.ok(request.directApi.history.some(row => row.role === 'assistant' && row.content.includes(summary)), request.message)
  }
  assert.equal(recall.priorDocuments, undefined)
  const excerpt = JSON.stringify([recall.directApi.history, recall.assetReference])
  assert.ok(excerpt.includes(summary) && excerpt.includes(correction))
  assert.notEqual(choice.assetFeedback, 'independent')
  assert.ok(choice.directApi.history.some(row => row.role === 'assistant' && row.content.includes(question)))
})
