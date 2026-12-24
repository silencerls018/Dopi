import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'
import { waitCanvasConnection } from './helpers/canvasConnection.mjs'

await withProductionFixture('tests/ux/canvas-local-layout.fixture.tsx', 'canvas-local-layout', async (page, { base }) => {
  await page.goto(base)
  await page.getByText('Hermes 保存的原对话', { exact: true }).waitFor()
  await page.evaluate(() => localLayout.seed())
  const read = () => page.evaluate(() => localLayout.read())
  const input = page.getByRole('textbox', { name: '画布助手输入' })
  const send = page.getByRole('button', { name: '发送', exact: true })
  async function check(text, label) {
    const before = await read()
    await input.fill(text)
    await send.click()
    await page.waitForFunction(id => {
      const { message } = localLayout.read()
      return message?.id !== id && message?.role === 'assistant' && message.status === 'done'
    }, before.message?.id, { timeout: 5000 })
    const after = await read()
    assert.deepEqual(await page.evaluate(() => [nativeCanvasAudit.requests.length, nativeCanvasAudit.hermesRequests.length]), [0, 0])
    assert.match(after.message.content, /已移动 263 个节点/)
    assert.equal(after.message.canvasActivity.length, 1)
    const [receipt] = after.message.canvasActivity
    assert.equal(receipt.toolName, 'oxlyc_organize_canvas')
    assert.equal(receipt.status, 'done')
    assert.equal(receipt.label, label)
    assert.equal(after.revision, before.revision + 1)
    assert.deepEqual(after.positions.slice(0, 3), before.positions.slice(0, 3))
    assert.notDeepEqual(after.positions.at(-1), before.positions.at(-1))
    assert.deepEqual(after.selected, before.selected)
    await page.evaluate(() => localLayout.undo())
    const restored = await read()
    assert.deepEqual(restored.positions, before.positions)
    assert.equal(restored.canUndo, false)
  }
  await check('整理画布', '按制作流程整理画布')
  const picker = page.getByRole('button', { name: '选择本机智能体', exact: true })
  await picker.click()
  await picker.click()
  await page.getByRole('dialog', { name: '选择本机智能体' }).getByRole('button', { name: 'WorkBuddy', exact: true }).click()
  await waitCanvasConnection(page, '本机 WorkBuddy 已连接')
  await check('按类别整理画布', '按类型整理画布')
  await input.fill('怎么整理画布？')
  await send.click()
  await page.waitForFunction(() => nativeCanvasAudit.requests.length === 1)
  assert.equal((await read()).canUndo, false)
  await page.evaluate(() => nativeCanvasFixture.emit({ type: 'result', result: { text: '说明操作方法。' } }))
  console.log('PASS local layout: Hermes and WorkBuddy, 266 nodes, protected group, one undo, no model; question routed normally')
})
