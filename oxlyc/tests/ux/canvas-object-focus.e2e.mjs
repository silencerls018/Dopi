import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'
import { waitCanvasConnection } from './helpers/canvasConnection.mjs'

await withProductionFixture('tests/ux/canvas-native-assistant.fixture.tsx', 'canvas-object-focus', async (page, { base }) => {
  await page.goto(base)
  await page.getByText('Hermes 保存的原对话', { exact: true }).waitFor()
  const ids = await page.evaluate(() => {
    const url = 'oxlyc-local://asset/native-fixture/private-form.png'
    const node = (id, title, extra) => ({ id, kind: 'image', title, position: { x: 0, y: 0 },
      prompt: '长词不应进入对象快照'.repeat(1000), ...extra })
    const many = Array.from({ length: 265 }, (_, i) => node('frame-' + i, '分镜 ' + i))
    nativeCanvasFixture.seedCanvas([
      node('invitation', '手绘邀请函', { result: { type: 'image', id: 'render-018', createdAt: 10, url } }),
      node('card', '正式邀请函资产', { references: [url], meta: { assetId: 'asset-002' } }),
      node('unrelated', '无关的飞船', { meta: { assetId: 'unrelated-asset' } }),
      ...many,
    ], [])
    return ['invitation', ...many.map(item => item.id)]
  })
  const send = page.getByRole('button', { name: '发送', exact: true })
  async function ask(key, selected, text) {
    const count = await page.evaluate(({ key, selected }) => {
      nativeCanvasFixture.selectNodes(selected)
      return nativeCanvasAudit[key].length
    }, { key, selected })
    await page.getByRole('textbox', { name: '画布助手输入' }).fill(text)
    await send.click()
    await page.waitForFunction(({ key, count }) => nativeCanvasAudit[key].length === count + 1, { key, count }, { timeout: 5000 })
    const data = await page.evaluate(key => {
      const request = nativeCanvasAudit[key].at(-1)
      if (key === 'requests') {
        nativeCanvasFixture.emit({ type: 'result', result: { text: '已回答。' } })
        return request
      }
      nativeCanvasFixture.finishHermes('已回答。')
      return request
    }, key)
    await send.waitFor()
    if (key === 'requests') {
      assert.equal(data.agent, 'workbuddy')
      assert.deepEqual(data.selectedNodeIds, selected)
      return data.canvasFocus
    }
    const raw = data.canvasTurnContext.split('\n').find(line => line.startsWith('{') && /"(?:selectedNodeIds|selectionCount)":/u.test(line))
    assert.ok(raw, 'Hermes needs a JSON turn context')
    const context = JSON.parse(raw)
    if (selected.length > 32) {
      assert.equal(context.selectionCount, selected.length)
      assert.equal(context.selectedNodeIds, undefined)
      assert.deepEqual(data.canvasSelectionIds, selected)
      assert.match(data.canvasTurnContext, /oxlyc_read_turn_selection/u)
      assert.ok(!data.canvasTurnContext.includes(selected.at(-1)))
    } else assert.deepEqual(context.selectedNodeIds, selected)
    return context.canvasFocus
  }
  for (const key of ['hermesRequests', 'requests']) {
    if (key === 'requests') {
      const picker = page.getByRole('button', { name: '选择本机智能体', exact: true })
      await picker.click()
      await picker.click()
      await page.getByRole('dialog', { name: '选择本机智能体' }).getByRole('button', { name: 'WorkBuddy', exact: true }).click()
      await waitCanvasConnection(page, '本机 WorkBuddy 已连接')
    }
    const focus = await ask(key, ['invitation'], '当前选中的图片和哪些节点有关联？')
    assert.equal(focus.source, 'selection')
    assert.equal(focus.count, 1)
    assert.equal(focus.nodes[0].nodeId, 'invitation')
    assert.equal(focus.nodes[0].resultId, 'render-018')
    assert.equal(focus.nodes[0].hasResult, true)
    assert.equal(focus.links[0].via, 'reference')
    assert.equal(focus.links[0].from, 'invitation')
    assert.equal(focus.links[0].to, 'card')
    assert.equal(focus.links[0].other.title, '正式邀请函资产')
    assert.equal(focus.links[0].other.assetId, 'asset-002')
    assert.doesNotMatch(JSON.stringify(focus), /长词不应|无关的飞船|unrelated|oxlyc-local|private-form/u)
    assert.equal(await ask(key, [], '现在选中了什么？'), undefined)
    const many = await ask(key, ids, '当前选中了多少个节点？')
    assert.equal(many.count, 266)
    assert.ok(many.nodes.length > 0 && many.nodes.length <= 6)
    assert.equal(many.partial, true)
    assert.ok(JSON.stringify(many).length <= 3400)
    assert.doesNotMatch(JSON.stringify(many), /frame-264|长词不应|无关的飞船|unrelated|oxlyc-local|private-form/u)
  }
  console.log('PASS Hermes and WorkBuddy: selected result, referenced asset, unselect, privacy, 266-node selection')
})
