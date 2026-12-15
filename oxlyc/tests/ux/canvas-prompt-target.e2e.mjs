import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-native-assistant.fixture.tsx', 'canvas-prompt-target', async (page, { base }) => {
  for (const agent of ['hermes', 'workbuddy']) {
    await page.goto(base + '?receipts=1')
    await page.evaluate(() => {
      const card = { id: 'night-restroom', category: 'scene', name: '宴会厅洗手间（夜）',
        canonicalName: '宴会厅洗手间', sourceName: '宴会厅洗手间', archived: false, prompt: '资产原词：亮白色大理石洗手台。' }
      window.oxlycDesktop.dramaAssets = {
        read: async () => ({ revision: 1, document: { library: { assets: [card] }, generation: {} } }),
        write: async () => { throw new Error('A rewrite draft must not write to the library') },
      }
      nativeCanvasFixture.seedCanvas([
        { id: 'shot-one', kind: 'video', title: '帘内', prompt: '第一镜原词：洗手间的幕帘。', position: { x: 0, y: 0 } },
        { id: 'shot-two', kind: 'video', title: '镜前', prompt: '第二镜原词：洗手间的镜面。', position: { x: 100, y: 0 } },
      ], [])
      nativeCanvasFixture.selectNode('shot-two')
    })
    if (agent === 'workbuddy') {
      const picker = page.getByRole('button', { name: '选择本机智能体', exact: true })
      await picker.click()
      if (!await page.getByRole('dialog', { name: '选择本机智能体' }).isVisible()) await picker.click()
      await page.getByRole('dialog', { name: '选择本机智能体' }).getByRole('button', { name: 'WorkBuddy', exact: true }).click()
    } else {
      const hermes = page.getByRole('button', { name: 'Hermes 模式', exact: true })
      if (await hermes.getAttribute('aria-pressed') !== 'true') await hermes.click()
    }
    const send = async text => {
      await page.getByRole('textbox', { name: '画布助手输入' }).fill(text)
      await page.getByRole('button', { name: '发送', exact: true }).click()
    }
    const card = page.getByRole('region', { name: '你想改哪一处的提示词？' }).last()
    await send('洗手间的灯光太亮了，压暗，保留冷暖对比')
    await card.getByRole('button', { name: '视频节点 · 镜前', exact: true }).waitFor()
    await send('提示词重新写')
    const current = page.locator('.canvas-assistant__messages').getByRole('region', { name: '你想改哪一处的提示词？' }).last()
    await current.getByRole('button', { name: '视频节点 · 帘内', exact: true }).waitFor()
    assert.deepEqual(await page.evaluate(() => [nativeCanvasAudit.reservations.length, nativeCanvasAudit.requests.length,
      nativeCanvasAudit.hermesRequests.length, nativeCanvasAudit.approvals.length]), [0, 0, 0, 0])
    const library = agent === 'hermes'
    await current.getByRole('button', { name: library ? '全剧资产库的资产提示词' : '视频节点 · 帘内', exact: true }).click()
    const stream = library ? 'hermesRequests' : 'requests'
    await page.waitForFunction(key => nativeCanvasAudit[key].length === 1, stream)
    const request = await page.evaluate(key => nativeCanvasAudit[key][0], stream)
    const context = request.canvasTurnContext?.split('\n\n').find(chunk => chunk.startsWith('{'))
    const canvas = context && JSON.parse(context)
    const reference = request.assetReference ?? canvas?.assetReference
    assert.equal(request.assetFeedback, library ? 'cardDraft' : 'prompt')
    if (library) assert.equal(request.assetFeedbackCardId, 'night-restroom')
    assert.deepEqual(request.selectedNodeIds ?? canvas?.selectedNodeIds, library ? [] : ['shot-one'])
    assert.match(reference, /压暗/u)
    assert.match(reference, /冷暖对比/u)
    assert.match(reference, library ? /资产原词/u : /第一镜原词/u)
    assert.doesNotMatch(reference, /第二镜原词/u, 'an unrelated selection must not supply the source text')
    await page.evaluate(key => {
      if (key === 'hermesRequests') nativeCanvasFixture.finishHermes('提示词草稿')
      else nativeCanvasFixture.emit({ type: 'result', result: { text: '提示词草稿' } })
    }, stream)
    await page.getByText('提示词草稿', { exact: true }).waitFor()
    assert.deepEqual(await page.evaluate(() => nativeCanvasFixture.canvasState().nodes.map(n => n.prompt)), ['第一镜原词：洗手间的幕帘。', '第二镜原词：洗手间的镜面。'])
    await send('请把玄关的资产提示词重写后贴给我')
    const names = page.getByRole('region', { name: '你指的是哪张正式资产卡？' }).last()
    await names.getByRole('button', { name: '宴会厅洗手间（夜）', exact: true }).waitFor()
    assert.equal(await page.evaluate(key => nativeCanvasAudit[key].length, stream), 1)
    await page.evaluate(() => sessionStorage.clear())
  }
  console.log('Verified both prompt-source choices, original edit instructions and zero tool turns before selection.')
})
