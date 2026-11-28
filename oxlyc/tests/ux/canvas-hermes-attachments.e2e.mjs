import assert from 'node:assert/strict'
import path from 'node:path'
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
  await dragTo(290, 190)
  await page.getByRole('menuitem', { name: 'Chat AI', exact: true }).click()
  await composer.getByText('拖线剧本.md', { exact: true }).waitFor()
  await page.getByRole('complementary', { name: 'Hermes 画布助手', exact: true }).waitFor()
  assert.equal(await input.inputValue(), '保留我的草稿')
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await page.waitForFunction(() => nativeCanvasAudit.hermesRequests.length === 3)
  assert.equal((await page.evaluate(() => nativeCanvasAudit.hermesRequests[2])).attachments[0].source.nodeId, 'script-node')
  await finish('菜单引用完成')
  const destination = await input.boundingBox()
  await dragTo(destination.x + 20, destination.y + 15)
  await composer.getByText('拖线剧本.md', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => nativeCanvasAudit.emptyDrops), 1)
  assert.equal(await page.evaluate(() => nativeCanvasAudit.requests.length), 0)
  await page.screenshot({ path: path.join(output, 'hermes-upload-and-node-reference.png'), fullPage: true })
})
