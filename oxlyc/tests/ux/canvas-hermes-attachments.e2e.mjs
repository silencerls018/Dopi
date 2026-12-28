import assert from 'node:assert/strict'
import path from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-native-assistant.fixture.tsx', 'canvas-hermes-attachments', async (page, { base, output }) => {
  await page.goto(base + '?attachments=1')
  const input = page.getByRole('textbox', { name: '画布助手输入' })
  const composer = page.locator('.canvas-assistant__composer')
  await page.getByText('Hermes 保存的原对话', { exact: true }).waitFor()
  const upload = async name => {
    const chooser = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: '添加文件', exact: true }).click()
    await (await chooser).setFiles({ name, mimeType: 'text/markdown', buffer: Buffer.from('这是本轮用户资料。') })
    await composer.locator('[data-attachment-status="ready"]').filter({ hasText: name }).waitFor()
  }
  const finish = async text => {
    await page.evaluate(text => nativeCanvasFixture.finishHermes(text), text)
    await page.getByText(text, { exact: true }).waitFor()
  }
  await upload('Hermes剧本.md')
  // Unsent files belong to the selected conversation and survive a round trip between modes.
  await page.getByRole('button', { name: '选择本机智能体', exact: true }).click()
  assert.equal(await composer.getByText('Hermes剧本.md', { exact: true }).count(), 0)
  await page.getByRole('button', { name: 'Hermes 模式', exact: true }).click()
  await composer.getByText('Hermes剧本.md', { exact: true }).waitFor()
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await page.waitForFunction(() => nativeCanvasAudit.hermesRequests.length === 1)
  assert.equal((await page.evaluate(() => nativeCanvasAudit.hermesRequests[0])).attachments[0].fileName, 'Hermes剧本.md')
  assert.equal(await page.evaluate(() => nativeCanvasAudit.requests.length), 0)
  await upload('排队.md')
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await page.getByRole('region', { name: '排队消息' }).getByText('排队.md', { exact: true }).waitFor()
  await finish('第一条完成')
  await page.waitForFunction(() => nativeCanvasAudit.hermesRequests.length === 2)
  assert.equal((await page.evaluate(() => nativeCanvasAudit.hermesRequests[1])).attachments[0].fileName, '排队.md')
  await finish('排队附件完成')

  await page.evaluate(() => nativeCanvasFixture.seedCanvas([{ id: 'script-node', kind: 'text', title: '拖线剧本', prompt: '节点原文',
    position: { x: 30, y: 30 }, size: { width: 300, height: 230 }, categoryId: 'text' }], []))
  await input.fill('保留我的草稿')
  const dragTo = async (x, y) => {
    const handle = await page.getByRole('button', { name: '拖出节点引用线' }).boundingBox()
    await page.mouse.move(handle.x + 10, handle.y + 10); await page.mouse.down()
    await page.mouse.move(x, y, { steps: 8 }); await page.mouse.up()
  }
  const subject = page.locator('.pet-dialog__subject')
  const handoff = page.getByRole('menuitem', { name: '交给画布助手', exact: true })
  const assertWire = async (count, id) => {
    await page.waitForFunction(n => nativeCanvasAudit.hermesRequests.length === n, count)
    const request = await page.evaluate(() => nativeCanvasAudit.hermesRequests.at(-1))
    assert.ok(!request.attachments?.length)
    const context = JSON.parse(request.canvasTurnContext.split('\n').find(line => line.startsWith('{') && line.includes('"canvasFocus"')))
    assert.deepEqual(context.selectedNodeIds, [id])
    assert.equal(context.canvasFocus.source, 'wire')
    assert.deepEqual(context.canvasFocus.nodes.map(node => node.nodeId), [id])
    return context.canvasFocus.nodes[0]
  }
  await dragTo(290, 190)
  await handoff.click()
  await subject.getByText('拖线剧本', { exact: true }).waitFor()
  assert.equal(await composer.locator('[data-attachment-status]').count(), 0)
  await page.getByRole('complementary', { name: 'Hermes 画布助手', exact: true }).waitFor()
  assert.equal(await input.inputValue(), '保留我的草稿')
  await page.getByRole('button', { name: '发送', exact: true }).click()
  assert.equal((await assertWire(3, 'script-node')).kind, 'text')
  await finish('菜单引用完成')
  await subject.waitFor({ state: 'detached' })
  const destination = await input.boundingBox()
  await dragTo(destination.x + 20, destination.y + 15)
  await subject.getByText('拖线剧本', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => nativeCanvasAudit.emptyDrops), 1)
  assert.equal(await page.evaluate(() => nativeCanvasAudit.requests.length), 0)
  await page.screenshot({ path: path.join(output, 'hermes-upload-and-node-reference.png'), fullPage: true })
  await subject.getByRole('button', { name: '移除引用' }).click()
  await subject.waitFor({ state: 'detached' })

  // A rendered video is still a node. Wiring it must not attach its output file or inherit an unrelated selection.
  await page.evaluate(() => {
    nativeCanvasFixture.seedCanvas([
      { id: 'station-video', kind: 'video', title: '旧车站站台', prompt: '晨雾中，列车缓慢驶入站台。', status: 'success',
        position: { x: 30, y: 50 }, categoryId: 'shots', result: { id: 'take-two', type: 'video', createdAt: 1,
          url: 'oxlyc-local://asset/native-fixture/station.mp4' } },
      { id: 'background', kind: 'image', title: '无关图片', prompt: '无关原词', position: { x: 430, y: 50 } },
    ], [])
    nativeCanvasFixture.selectNode('background')
  })
  await input.fill('这份草稿稍后再发')
  await dragTo(290, 190)
  await handoff.click()
  await subject.getByText('旧车站站台', { exact: true }).waitFor()
  assert.equal(await composer.locator('[data-attachment-status]').count(), 0)
  assert.equal(await input.inputValue(), '这份草稿稍后再发')
  assert.equal(await page.evaluate(() => nativeCanvasAudit.hermesRequests.length), 3)
  await composer.getByRole('button', { name: '优化提示词', exact: true }).click()
  const video = await assertWire(4, 'station-video')
  assert.equal(video.kind, 'video')
  assert.equal(video.hasPrompt, true)
  assert.equal(video.resultId, 'take-two')
  assert.equal(video.resultType, 'video')
  assert.equal(await page.evaluate(() => nativeCanvasAudit.uploaded.length), 2)
  await finish('车站镜头优化稿已给出。')
  await subject.waitFor({ state: 'detached' })
  assert.equal(await input.inputValue(), '这份草稿稍后再发')

  // The clip is resolved for an actual frame review or video operation, never on drop.
  for (const [count, action] of [[5, '帮我看看'], [6, '把这段视频压缩到 8 MB']]) {
    const box = await input.boundingBox()
    await dragTo(box.x + 12, box.y + 12)
    await subject.getByText('旧车站站台', { exact: true }).waitFor()
    assert.equal(await composer.locator('[data-attachment-status]').count(), 0)
    if (count === 5) await composer.getByRole('button', { name: action, exact: true }).click()
    else {
      await input.fill(action)
      await page.getByRole('button', { name: '发送', exact: true }).click()
    }
    await page.waitForFunction(n => nativeCanvasAudit.hermesRequests.length === n, count, { timeout: 5000 })
    const media = await page.evaluate(() => nativeCanvasAudit.hermesRequests.at(-1))
    assert.equal(media.attachments.length, 1)
    assert.equal(media.attachments[0].source.nodeId, 'station-video')
    assert.equal(media.attachments[0].url, 'oxlyc-local://asset/native-fixture/station.mp4')
    assert.deepEqual(media.canvasSelectionIds, ['station-video'])
    assert.match(media.canvasTurnContext, /"source":"wire"/u)
    await finish('已收到成片引用 ' + count)
    await subject.waitFor({ state: 'detached' })
    if (count === 5) assert.equal(await input.inputValue(), '这份草稿稍后再发')
  }

  // Recover the original file in a saved conversation after a provider emits its tool protocol as text.
  await page.goto(base + '?attachments=1&receipts=1')
  await page.getByText('Hermes 保存的原对话', { exact: true }).waitFor()
  const documentName = '冰场剧本.docx'
  const chooseDocument = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '添加文件', exact: true }).click()
  const documentBytes = zipSync({ 'word/document.xml': strToU8('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>第一场，冰场入口。</w:t></w:r></w:p></w:body></w:document>') })
  await (await chooseDocument).setFiles({ name: documentName,
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: Buffer.from(documentBytes) })
  await composer.locator('[data-attachment-status="ready"]').filter({ hasText: documentName }).waitFor()
  await input.fill('这个就是')
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await page.waitForFunction(() => nativeCanvasAudit.hermesRequests.length === 1)
  const original = await page.evaluate(() => nativeCanvasAudit.hermesRequests[0])
  const marker = '<｜DSML｜calls><｜DSML｜invoke name="tool_search"><｜DSML｜parameter name="query" string="true">oxlyc_read_chat_attachment</｜DSML｜parameter></｜DSML｜invoke></｜DSML｜calls>'
  const first = '<｜DS'
  await page.evaluate(value => nativeCanvasFixture.emitHermes({ type: 'content-delta', delta: value }), first)
  assert.equal(await page.getByText(first, { exact: false }).count(), 0)
  await page.evaluate(({ marker, first }) => {
    nativeCanvasFixture.emitHermes({ type: 'content-delta', delta: marker.slice(first.length) })
    nativeCanvasFixture.finishHermes(marker)
  }, { marker, first })
  const retry = page.getByRole('button', { name: '重发原消息', exact: true })
  await retry.waitFor()
  assert.equal(await page.getByText('oxlyc_read_chat_attachment', { exact: false }).count(), 0)
  await page.waitForFunction(() => sessionStorage.getItem('receipt-conversations')?.includes('这一步没有返回处理结果') || sessionStorage.getItem('receipt-conversations')?.includes('DSML'))
  await page.reload()
  await retry.waitFor()
  // Older versions saved the raw tool request as a successful response.
  await page.evaluate(marker => {
    const saved = JSON.parse(sessionStorage.getItem('receipt-conversations'))
    const area = saved.roles['canvas-assistant'].generation
    const last = area.threads.find(thread => thread.id === area.activeId).messages.at(-1)
    Object.assign(last, { content: marker.replaceAll('｜', '｜｜'), status: 'done' })
    sessionStorage.setItem('receipt-conversations', JSON.stringify(saved))
  }, marker)
  await page.reload()
  await retry.waitFor()
  assert.equal(await page.getByText('oxlyc_read_chat_attachment', { exact: false }).count(), 0)
  await input.fill('这是我下一条要发的消息')
  await retry.click()
  await page.waitForFunction(() => nativeCanvasAudit.hermesRequests.length === 1)
  const resent = await page.evaluate(() => nativeCanvasAudit.hermesRequests[0])
  assert.deepEqual(resent.attachments, original.attachments)
  assert.match(resent.prompt, /这个就是/u)
  assert.equal(await page.evaluate(() => nativeCanvasAudit.uploaded.length), 0)
  assert.equal(await input.inputValue(), '这是我下一条要发的消息')
  await finish('第一场发生在冰场入口。')

  // A completed attachment read can be followed by a search which never executed.
  await input.fill('按场次放置视频草稿')
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await page.waitForFunction(() => nativeCanvasAudit.hermesRequests.length === 2)
  const search = '<tool_search> <query>oxlyc_scene_canvas</query> </tool_search> <tool_search> <query>oxlyc_create_video_node oxlyc_add_nodes</query> </tool_search>'
  await page.evaluate(() => {
    nativeCanvasFixture.emitHermes({ type: 'canvas-activity', activity: { id: 'read-script',
      toolName: 'oxlyc_read_chat_attachment', label: '读取聊天附件', status: 'done', startedAt: 10, finishedAt: 11 } })
    nativeCanvasFixture.emitHermes({ type: 'content-delta', delta: '<tool_se' })
  })
  assert.equal(await page.getByText('<tool_se', { exact: false }).count(), 0)
  await page.evaluate(search => {
    nativeCanvasFixture.emitHermes({ type: 'content-delta', delta: search.slice('<tool_se'.length) })
    nativeCanvasFixture.finishHermes(search)
  }, search)
  const lastReply = page.locator('article').last()
  await lastReply.getByRole('button', { name: '重发原消息' }).waitFor()
  assert.equal(await lastReply.getByText('oxlyc_scene_canvas', { exact: false }).count(), 0)
  await lastReply.locator('summary').click()
  await lastReply.getByText('读取聊天附件', { exact: true }).waitFor()
  await lastReply.getByText('已完成', { exact: true }).waitFor()
  await page.waitForFunction(() => sessionStorage.getItem('receipt-conversations')?.includes('read-script'))
  await page.evaluate(search => {
    const saved = JSON.parse(sessionStorage.getItem('receipt-conversations'))
    const area = saved.roles['canvas-assistant'].generation
    const last = area.threads.find(thread => thread.id === area.activeId).messages.at(-1)
    Object.assign(last, { content: search, status: 'done' })
    sessionStorage.setItem('receipt-conversations', JSON.stringify(saved))
  }, search)
  await page.reload()
  await lastReply.getByRole('button', { name: '重发原消息' }).click()
  await page.waitForFunction(() => nativeCanvasAudit.hermesRequests.length === 1)
  assert.match((await page.evaluate(() => nativeCanvasAudit.hermesRequests[0])).prompt, /按场次放置视频草稿/u)
  await finish('已按场次放置视频草稿。')

  // Older assistants reported a normal reply after reading the file and declining the task.
  await upload('按集分组.md')
  await input.fill('每集放到新的子项目，按每组的名称建视频节点')
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await page.waitForFunction(() => nativeCanvasAudit.hermesRequests.length === 2)
  const episodeRequest = await page.evaluate(() => nativeCanvasAudit.hermesRequests.at(-1))
  await page.evaluate(() => nativeCanvasFixture.emitHermes({ type: 'canvas-activity',
    activity: { id: 'read-episodes', toolName: 'oxlyc_read_chat_attachment', label: '读取聊天附件', status: 'done' } }))
  await finish('我读了附件，请先手动创建子项目。')
  for (const count of [3, 4]) {
    await input.fill('给你权限了')
    await page.getByRole('button', { name: '发送', exact: true }).click()
    await page.waitForFunction(count => nativeCanvasAudit.hermesRequests.length === count, count)
    await finish('这次未执行。' + count)
  }
  await page.waitForFunction(() => sessionStorage.getItem('receipt-conversations')?.includes('这次未执行。4'))
  await page.reload()
  const withOriginal = page.locator('article').filter({ hasText: '我读了附件，请先手动创建子项目。' })
  await withOriginal.getByRole('button', { name: '重发原消息' }).click()
  await page.waitForFunction(() => nativeCanvasAudit.hermesRequests.length === 1)
  const episodeRetry = await page.evaluate(() => nativeCanvasAudit.hermesRequests[0])
  assert.equal(episodeRetry.prompt, episodeRequest.prompt)
  assert.deepEqual(episodeRetry.attachments, episodeRequest.attachments)
  assert.equal(await page.evaluate(() => nativeCanvasAudit.uploaded.length), 0)
  await page.evaluate(() => nativeCanvasFixture.emitHermes({ type: 'canvas-activity',
    activity: { id: 'place-episodes', toolName: 'oxlyc_scene_canvas', label: '整理子项目', status: 'done' } }))
  await finish('已按集建好子项目。')
  assert.equal(await lastReply.getByRole('button', { name: '重发原消息' }).count(), 0)
})
