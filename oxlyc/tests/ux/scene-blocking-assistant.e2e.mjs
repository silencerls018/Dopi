import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/scene-blocking-assistant.fixture.tsx', 'scene-blocking-assistant', async (page, {base}) => {
  await page.addInitScript(() => {
    const archive = { id: 'archive', title: '只读旧对话', createdAt: 1, updatedAt: 1,
      messages: [{ id: 'old', role: 'user', content: '原来的镜头' }] }
    sessionStorage.setItem('receipt-conversations', JSON.stringify({ v: 3, roles: {
      director: { generation: { activeId: archive.id, threads: [archive] } },
    } }))
  })
  await page.goto(base + '?receipts=1')
  await page.getByRole('button', { name: '会话历史', exact: true }).click()
  await page.getByRole('button', { name: '只读旧对话' }).click()
  await page.getByRole('button', { name: '返回画布助手' }).waitFor()
  await page.evaluate(() => {
    nativeCanvasFixture.seedCanvas([{ id: 'shot-one', kind: 'video', title: '入口', prompt: '队长在门口。', position: { x: 0, y: 0 } }], [])
    window.dispatchEvent(new CustomEvent('oxlyc:scene-blocking-open', {
      detail: { projectId: 'native-fixture', canvasId: 'canvas-one', nodeId: 'shot-one' },
    }))
  })
  await page.getByRole('button', { name: '让画布助手画本镜站位图' }).click()
  const single = page.getByRole('region', { name: '待发送的本镜站位任务' })
  await single.getByRole('button', { name: '取消' }).click()
  assert.equal(await page.getByRole('button', { name: '返回画布助手' }).count(), 0)
  await page.getByRole('button', { name:'选择本机智能体', exact:true }).click()
  const draft = page.getByRole('textbox', { name:'画布助手输入' })
  await draft.fill('保留这份其他工作的草稿')
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('oxlyc:scene-blocking-open', {
    detail: { projectId:'native-fixture', canvasId:'canvas-one', nodeId:'shot-one' },
  })))
  await page.getByRole('button', {name:'全剧站位图',exact:true}).click()
  await page.getByText('提示词工具',{exact:true}).click()
  await page.getByRole('button',{name:'让画布助手按所选 Skill 写词'}).click()
  const card = page.getByRole('region', { name:'待发送的全剧站位任务' })
  await card.waitFor()
  assert.equal(await page.evaluate(() => nativeCanvasAudit.requests.length + nativeCanvasAudit.hermesRequests.length), 0)
  await card.getByRole('button', {name:/发送给/}).click()
  await page.waitForFunction(() => nativeCanvasAudit.requests.length === 1)
  assert.equal(await draft.inputValue(), '保留这份其他工作的草稿')
  assert.match(await page.evaluate(() => nativeCanvasAudit.requests[0].message), /oxlyc_scene_blocking/)
  assert.match(await page.evaluate(() => nativeCanvasAudit.requests[0].message), /不提交图片生成/)
  await page.evaluate(() => nativeCanvasFixture.emit({ type: 'result', result: { text: '全剧写词完成' } }))
  await page.getByText('全剧写词完成', { exact: true }).waitFor()

  // A single-shot task must keep the original target, even with a different node selected and no linked script.
  await page.evaluate(() => {
    const shot = { id: 'shot-one', title: '1-2 宴会厅 · 镜1', kind: 'video', prompt: '佩佩站在门口。', position: { x: 0, y: 0 } }
    nativeCanvasFixture.seedCanvas([shot, { ...shot, id: 'other', title: '1-1 洗手间' }], [])
    nativeCanvasFixture.selectNode('other')
    window.dispatchEvent(new CustomEvent('oxlyc:scene-blocking-open', {
      detail: { projectId: 'native-fixture', canvasId: 'canvas-one', nodeId: shot.id },
    }))
  })
  await page.getByRole('button', { name: '让画布助手画本镜站位图' }).click()
  await single.getByText('1-2 宴会厅 · 镜1', { exact: true }).waitFor()
  await single.getByRole('button', { name: '选站位图模型' }).click()
  const models = single.getByRole('combobox', { name: '首图模型', exact: true })
  await models.selectOption({ label: '可用平台 · 测试生图' })
  assert.equal(await models.locator('option').count(), 2)
  await page.evaluate(() => nativeCanvasFixture.switchCanvas('canvas-two'))
  await single.waitFor({ state: 'hidden' })
  await page.evaluate(() => nativeCanvasFixture.switchCanvas('canvas-one'))
  await single.waitFor()
  assert.equal(await page.evaluate(() => nativeCanvasAudit.requests.length + nativeCanvasAudit.hermesRequests.length), 1)
  await page.evaluate(() => { nativeCanvasAudit.rejectNextStart = true })
  await single.getByRole('button', { name: /发送给/ }).click()
  await page.waitForFunction(() => nativeCanvasAudit.requests.length === 2)
  const sent = await page.evaluate(() => nativeCanvasAudit.requests[1])
  assert.deepEqual(sent.selectedNodeIds, ['shot-one'])
  assert.equal(sent.canvasId, 'canvas-one')
  assert.match(sent.message, /请画本镜站位图/u)
  assert.match(sent.message, /站位首图模型：可用平台 · 测试生图 \[connected\/image\]/u)
  assert.equal(await draft.inputValue(), '保留这份其他工作的草稿')
  assert.deepEqual(await page.evaluate(() => nativeCanvasFixture.canvasState().selected), ['other'])
  await page.getByRole('button', { name: '重发原消息' }).click()
  await page.waitForFunction(() => nativeCanvasAudit.requests.length === 3)
  assert.deepEqual(await page.evaluate(() => nativeCanvasAudit.requests[2].selectedNodeIds), ['shot-one'])
})
