import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'
import { legacyPromptSourceThread } from './helpers/legacyPromptSourceThread.mjs'

const requirements = [
  '把这个提示词改成：',
  '1. 前景：裙摆遮挡',
  '2. 中景：人物主体',
  '3. 后景：有一些逆光的灯、烟雾、云雾等',
  '4. 机位：极低机位仰拍',
  '5. 主体动作：主体看着镜头，在优美地跳舞旋转',
  '',
  '其他内容都保持不变。',
].join('\n')
const original = 'A breathtaking masterpiece of surrealist fine-art photography, seamlessly blending classical Chinese Tang Dynasty aesthetics, European Baroque romanticism, Old Master oil painting and cinematic magical realism. ' +
  'A dancer in a blue dress turns gracefully before an ornate gilded frame. '.repeat(32) + 'The final embroidery is pale silver.'
const revision = 'An embroidered silk hem sweeps past a ground-level camera. ' +
  'A dancer spins through shafts of golden light, holding the gaze of the viewer. '.repeat(28) + 'Behind her, mist surrounds the lanterns.'
const followup = '刚才让你改的极地机位跳舞旋转那个，你还记得提示词吗？那个提示词还要重新改，就是要镜头贴地仰拍，极端一点的镜头'

// Only Hermes shares a visible conversation between canvases. A native assistant
// must be able to resume a draft within its own canvas-scoped thread.
function legacyThread(agent) {
  const canvasId = agent === 'hermes' ? 'canvas-previous' : 'canvas-one'
  const messages = [
    { id: 'draft', role: 'user', content: requirements + original, canvasRequest: { canvasId, revisionNodeId: 'obsolete-node' } },
    { id: 'revised', role: 'assistant', status: 'done',
      content: '没有写回旧节点，完整改稿如下。\n\n```prompt\n' + revision + '\n```' },
    { id: 'translation', role: 'user', content: '把地铁站这段提示词的对白改成英文。', canvasRequest: { canvasId: 'canvas-one' } },
    { id: 'unrelated', role: 'assistant', status: 'done',
      content: '```prompt\n' + 'A subway train pulls away as two passengers wave from the platform. '.repeat(8) + '\n```' },
  ]
  const role = agent === 'hermes' ? 'canvas-assistant' : 'canvas-native-workbuddy:canvas-one'
  const thread = { id: 'draft-thread', title: '改稿记录', createdAt: 100, updatedAt: 200, messages }
  return { v: 3, roles: { [role]: { generation: { activeId: thread.id, threads: [thread] } } } }
}

await withProductionFixture('tests/ux/canvas-native-assistant.fixture.tsx', 'canvas-independent-task', async (page, { base }) => {
  const input = page.getByRole('textbox', { name: '画布助手输入' })
  const independentOption = page.getByRole('button', { name: '独立任务', exact: true })
  const picker = page.getByRole('region', { name: '你想改哪一处的提示词？' })
  async function send(text) {
    await input.fill(text)
    await page.getByRole('button', { name: '发送', exact: true }).click()
  }
  for (const agent of ['workbuddy', 'hermes']) {
    const stream = agent === 'hermes' ? 'hermesRequests' : 'requests'
    async function fresh(saved) {
      if (saved) await page.evaluate(value => window.sessionStorage.setItem('receipt-conversations', JSON.stringify(value)), saved)
      await page.goto(base + '?attachments=1&theme=' + (agent === 'workbuddy' ? 'dark' : 'light') + (saved ? '&receipts=1' : ''))
      await input.waitFor()
      if (agent === 'workbuddy') {
        const button = page.getByRole('button', { name: '选择本机智能体', exact: true })
        const dialog = page.getByRole('dialog', { name: '选择本机智能体' })
        await button.click()
        if (!await dialog.isVisible()) await button.click()
        await dialog.getByRole('button', { name: 'WorkBuddy', exact: true }).click()
      } else {
        const button = page.getByRole('button', { name: 'Hermes 模式', exact: true })
        if (await button.getAttribute('aria-pressed') !== 'true') await button.click()
      }
      await seed()
    }
    async function seed() {
      return page.evaluate(() => nativeCanvasFixture.seedCanvas([
        { id: 'background-1', kind: 'video', title: '山道与门口', prompt: '不应泄露的山道原词', position: { x: 370, y: 510 } },
        { id: 'background-2', kind: 'video', title: '解开钢索', prompt: '不应泄露的钢索原词', position: { x: 110, y: 64 } },
      ], []))
    }
    async function request(count) {
      try {
        await page.waitForFunction(([key, n]) => nativeCanvasAudit[key].length >= n, [stream, count], { timeout: 6000 })
      } catch (error) {
        console.error(agent, 'waiting for request', count, 'source pickers', await picker.count(),
          (await page.locator('.canvas-assistant__messages').innerText()).slice(-200))
        throw error
      }
      const requests = await page.evaluate(key => nativeCanvasAudit[key], stream)
      assert.equal(requests.length, count, 'each user message should trigger only one provider call')
      return requests.at(-1)
    }
    async function independent(count, ...expected) {
      const row = await request(count)
      assert.equal(row.assetFeedback, 'independent')
      if (stream === 'requests') assert.equal(row.agent, agent)
      for (const part of expected) assert.ok((row.message ?? row.prompt).includes(part), agent + ' lost ' + part.slice(0, 40))
      assert.deepEqual(row.selectedNodeIds ?? [], [])
      assert.deepEqual(row.skillIds ?? [], [])
      assert.ok(!row.canvasSkillId && !row.clarification?.length)
      assert.ok(!row.assetReference && !row.promptEdit && !row.canvasFocus && !row.sceneReference)
      assert.ok(!row.canvasTurnContext, 'no Hermes canvas context on an independent turn')
      assert.doesNotMatch(JSON.stringify(row), /background-[12]|山道与门口|解开钢索|不应泄露/u)
      return row
    }
    async function finish(text) {
      await page.evaluate(([key, text]) => {
        if (key === 'hermesRequests') nativeCanvasFixture.finishHermes(text)
        else nativeCanvasFixture.emit({ type: 'result', result: { text } })
      }, [stream, text])
      await page.getByRole('button', { name: '停止回复', exact: true }).waitFor({ state: 'hidden', timeout: 5000 })
    }

    // There is no separator between the last instruction and the full original.
    await fresh()
    await send(requirements + original)
    await independent(1, requirements + original)
    await finish('改写完成。')
    await send('把上面这条提示词改成蓝色裙摆，其他保持不变。')
    await independent(2, '蓝色裙摆')
    await finish('已保留其余内容。')
    assert.equal(await picker.count(), 0)
    console.log('PASS ' + agent + ' · inline prompt and requirements arrive intact')

    // Resume the delivered draft, not the original or the immediately preceding topic.
    await fresh(legacyThread(agent))
    const messages = page.locator('.canvas-assistant__messages')
    await messages.getByText('把地铁站这段提示词的对白改成英文。', { exact: true }).waitFor({ timeout: 5000 })
    if (agent === 'workbuddy') await page.evaluate(() => nativeCanvasFixture.selectNode('background-2'))
    await send(followup)
    const resumed = await independent(1, revision, followup)
    assert.doesNotMatch(JSON.stringify(resumed), /ornate gilded frame|obsolete-node|旧节点|地铁站|subway train/u)
    assert.equal(await messages.getByText(followup, { exact: true }).count(), 1, 'only user text belongs in the new bubble')
    assert.equal(await picker.count(), 0)
    await finish('<｜｜DSML｜｜ calls><｜｜DSML｜｜ invoke name="oxlyc_find_canvas_nodes"></｜｜DSML｜｜ invoke></｜｜DSML｜｜ calls>')
    await messages.getByText('独立任务未执行工具指令').waitFor({ timeout: 5000 })
    assert.doesNotMatch(await messages.innerText(), /DSML|oxlyc_find_canvas_nodes/u)
    await page.getByRole('button', { name: '重发原消息', exact: true }).click({ timeout: 5000 })
    const retried = await independent(2, revision, followup)
    assert.doesNotMatch(JSON.stringify(retried), /DSML|oxlyc_find_canvas_nodes|ornate gilded frame|subway train/u)
    await finish('已按贴地仰拍调整。')
    console.log('PASS ' + agent + ' · resumed the delivered draft after a topic change and a tool-only error')

    const interrupted = '舞者的提示词改成低机位仰拍，保留天蓝色的裙摆。'
    await fresh()
    await send(interrupted)
    const received = await request(1)
    assert.equal(received.message ?? received.prompt, interrupted)
    assert.equal(await picker.count(), 0)
    await finish('请把原词贴给我。')

    await fresh(legacyPromptSourceThread(agent, interrupted))
    await picker.waitFor({ timeout: 5000 })
    assert.equal(await page.evaluate(key => nativeCanvasAudit[key].length, stream), 0)
    const correction = '只改这个提示词这是一个跟画布没关系的任务'
    await send(correction)
    await independent(1, interrupted, correction)
    await finish('明白了。')
    assert.ok(await picker.count() <= 1, 'must not ask the same target question again')
    await send(original)
    await independent(2, original)
    await finish('要修改哪些地方？')
    await send(requirements)
    await independent(3, original, requirements)
    await finish('已按五点要求改好。')
    assert.ok(await picker.count() <= 1, 'a separately supplied original must not prompt a new picker')
    console.log('PASS ' + agent + ' · explicit correction recovers the intercepted request')

    // The same pasted draft must bypass an unrelated video selection.
    await fresh()
    await page.evaluate(() => nativeCanvasFixture.selectNode('background-2'))
    const before = await page.evaluate(() => nativeCanvasFixture.canvasState())
    await send(requirements + original)
    await independent(1, requirements + original)
    await finish('改写完成。')
    assert.equal(await independentOption.count(), 0)
    assert.equal(await picker.count(), 0)
    assert.deepEqual(await page.evaluate(() => nativeCanvasFixture.canvasState()), before)
    await send('请查看选中节点的内容')
    const canvas = await request(2)
    assert.notEqual(canvas.assetFeedback, 'independent')
    const context = canvas.canvasTurnContext?.split('\n\n').find(part => part.startsWith('{'))
    assert.deepEqual(canvas.selectedNodeIds ?? JSON.parse(context).selectedNodeIds, ['background-2'])
    await finish('画布节点可用。')
    console.log('PASS ' + agent + ' · pasted original wins over selection, then explicit canvas request uses the same node')
  }
})
