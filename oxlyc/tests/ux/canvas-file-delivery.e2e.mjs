import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

// Use the chat UI to replay an SRT correction and a request for the actual file.
// The signed HTTP and filesystem paths are exercised separately by deliverCanvasFile.test.ts.
await withProductionFixture('tests/ux/canvas-native-assistant.fixture.tsx', 'canvas-file-delivery', async (page, { base, output }) => {
  await page.goto(base + '?attachments=1&receipts=1')
  const input = page.getByRole('textbox', { name: '画布助手输入' })
  await page.getByText('Hermes 保存的原对话', { exact: true }).waitFor()
  const source = '原字幕.srt'
  const choose = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '添加文件', exact: true }).click()
  await (await choose).setFiles({ name: source, mimeType: 'application/octet-stream',
    buffer: Buffer.from('1\r\n00:00:12,166 --> 00:00:13,866\r\n第一句\r\n') })
  await page.locator('[data-attachment-status="ready"]').filter({ hasText: source }).waitFor()
  async function send(text, index) {
    await input.fill(text)
    await page.getByRole('button', { name: '发送', exact: true }).click()
    await page.waitForFunction(n => nativeCanvasAudit.hermesRequests.length === n, index)
    return page.evaluate(n => nativeCanvasAudit.hermesRequests[n - 1], index)
  }
  const initial = await send('你对照这个台词文件看一下，里面有没有错的。如果有错的台词，对照原剧本', 1)
  assert.equal(initial.attachments[0].fileName, source)
  await page.evaluate(() => {
    nativeCanvasFixture.emitHermes({ type: 'canvas-activity', activity: { id: 'read-file', label: '读取聊天附件',
      toolName: 'oxlyc_read_chat_attachment', status: 'done', startedAt: 1, finishedAt: 2 } })
    nativeCanvasFixture.finishHermes('已核对第一句。')
  })
  await page.getByText('已核对第一句。', { exact: true }).waitFor()
  const review = await send('按照原剧本，原剧本里没有的全部去掉，原剧本里有的按原剧本完全对齐。然后把这个文件给我一份新的、优化后的', 2)
  assert.equal(review.priorDocuments?.[0]?.fileName, source)
  await page.evaluate(() => nativeCanvasFixture.finishHermes('已校改。'))
  await page.getByText('已校改。', { exact: true }).waitFor()
  const retry = await send('你直接给我文件呗', 3)
  assert.equal(retry.priorDocuments?.[0]?.fileName, source)
  const fileName = '校对版.srt'
  await page.evaluate(fileName => {
    nativeCanvasFixture.emitHermes({ type: 'canvas-activity', activity: { id: 'deliver', label: '交付文件',
      toolName: 'oxlyc_deliver_file', status: 'done', startedAt: 4, finishedAt: 5,
      deliveredFile: { projectId: 'native-fixture', fileName, bytes: 72 } } })
    nativeCanvasFixture.finishHermes('已按原时间码保存。')
  }, fileName)
  await page.getByText('已按原时间码保存。', { exact: true }).waitFor()
  await page.getByRole('button', { name: '打开文件：' + fileName, exact: true }).click()
  await page.getByRole('button', { name: '在文件夹中显示：' + fileName, exact: true }).click()
  assert.deepEqual(await page.evaluate(() => nativeCanvasAudit.fileActions),
    ['open', 'reveal'].map(action => ({ projectId: 'native-fixture', path: './exports/画布助手/' + fileName, action })))
  await page.screenshot({ path: path.join(output, 'subtitle-delivery.png'), fullPage: true })
})
