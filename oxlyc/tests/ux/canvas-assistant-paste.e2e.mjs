import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

// Exercise the actual textarea and both message transports without reading or
// overwriting the user's OS clipboard or calling a real model.
await withProductionFixture('tests/ux/canvas-native-assistant.fixture.tsx', 'canvas-assistant-paste', async (page, { base }) => {
  page.setDefaultTimeout(8000)
  await page.goto(base + '?attachments=1')
  await page.getByText('Hermes 保存的原对话', { exact: true }).waitFor()
  const input = page.getByRole('textbox', { name: '画布助手输入' })
  const composer = page.locator('.canvas-assistant__composer')
  const send = page.getByRole('button', { name: '发送', exact: true })
  const ready = composer.locator('[data-attachment-status=ready]')
  const paste = async (files, text = '', itemsOnly = false) => input.evaluate((el, { files, text, itemsOnly }) => {
    const data = new DataTransfer()
    if (text) data.setData('text/plain', text)
    for (const [name, type, content] of files) data.items.add(new File([content], name, { type }))
    if (itemsOnly) Object.defineProperty(data, 'files', { value: [] })
    const event = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
    el.dispatchEvent(event)
    return event.defaultPrevented
  }, { files, text, itemsOnly })

  const draft = '保留这段草稿'
  await input.fill(draft)
  await input.evaluate(el => {
    const data = new DataTransfer()
    Object.defineProperty(data, 'types', { value: ['Files'] })
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })
  await composer.getByRole('alert').filter({ hasText: '文件已移动或无法读取' }).waitFor()
  await composer.getByRole('button', { name: '关闭附件提示' }).click()
  for (const text of ['普通文字', 'C:\\目录\\剧本.docx', 'file:///example.pdf']) assert.equal(await paste([], text), false)
  assert.equal(await page.evaluate(() => nativeCanvasAudit.uploaded.length), 0)
  assert.equal(await paste([['剧本.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', '剧本正文']]), true)
  await ready.waitFor()
  const mix = [['分镜.pdf', 'application/pdf', '分镜'], ['截图.png', 'image/png', 'pixels'],
    ['消息记录.abc', '', '原始内容'], ['示例.zip', 'application/zip', '归档'], ['预览.mp4', 'video/mp4', '视频'],
    ['预算.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '表格'], ['对白.wav', 'audio/wav', '音频']]
  assert.equal(await paste(mix, '不应额外粘贴为文字'), true)
  await ready.nth(mix.length).waitFor()
  assert.equal(await ready.count(), mix.length + 1)
  assert.equal(await input.inputValue(), draft)
  assert.equal(await page.evaluate(() => nativeCanvasAudit.hermesRequests.length), 0)
  assert.equal(await page.evaluate(() => nativeCanvasAudit.uploaded.length), mix.length + 1)
  assert.equal(await page.evaluate(() => nativeCanvasAudit.uploaded.find(f => f.fileName === '消息记录.abc').text), '原始内容')
  await send.click()
  await page.waitForFunction(() => nativeCanvasAudit.hermesRequests.length === 1)
  const first = await page.evaluate(() => nativeCanvasAudit.hermesRequests[0].attachments)
  assert.deepEqual(first.map(f => f.fileName), ['剧本.docx', ...mix.map(f => f[0])])
  assert.equal(first[2].kind, 'image')
  assert.equal(first[3].contentType, 'application/octet-stream')
  assert.ok(first.every(f => f.url.startsWith('oxlyc-local://asset/native-fixture/')))
  await page.evaluate(() => nativeCanvasFixture.finishHermes('收到这一组文件。'))
  await page.getByText('收到这一组文件。', { exact: true }).waitFor()
  await page.getByRole('button', { name: '选择本机智能体', exact: true }).click()
  await input.fill('下一轮')
  await page.evaluate(() => { nativeCanvasAudit.deferNextUpload = true })
  assert.equal(await paste([['台词.txt', 'text/plain', '台词内容']], '', true), true)
  await composer.locator('[data-attachment-status=uploading]').waitFor()
  assert.equal(await send.isEnabled(), false)
  await page.waitForFunction(() => nativeCanvasAudit.uploaded.some(f => f.fileName === '台词.txt'))
  await page.evaluate(() => nativeCanvasFixture.finishUpload())
  await ready.waitFor()
  await send.click()
  await page.waitForFunction(() => nativeCanvasAudit.requests.length === 1)
  assert.deepEqual(await page.evaluate(() => nativeCanvasAudit.requests[0].attachments.map(f => f.fileName)), ['台词.txt'])
  assert.equal(await page.evaluate(() => nativeCanvasAudit.imports.length), 0)
  console.log('PASS: text, mixed file paste, clipboard items fallback, upload gating and both assistant transports')
})
