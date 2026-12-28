import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

function assetReference(request) {
  if (request.assetReference !== undefined) return request.assetReference
  const data = request.canvasTurnContext.split('\n\n').find(block => block.startsWith('{'))
  return JSON.parse(data).assetReference
}

await withProductionFixture('tests/ux/canvas-native-assistant.fixture.tsx', 'canvas-asset-feedback', async (page, { base }) => {
  const prompt = '十八世纪法国，修道院门厅。少女穿亚麻礼服。古装悬疑电影，克制的烛光。'
  const original = '该版实际用词：旧石墙，浅金色长裙，柔和侧光。'
  for (const agent of ['workbuddy', 'hermes']) {
    await page.goto(base + '?receipts=1')
    await page.evaluate(([prompt, original]) => nativeCanvasFixture.seedCanvas([
      { id: 'hero-v3', title: '妮刻娅-3', kind: 'image', categoryId: 'cast', position: { x: 0, y: 0 }, prompt,
        result: { id: 'photo-v3', type: 'image', createdAt: 1, provenance: { timestamp: 1, prompt: original } } },
      { id: 'other', title: '无关人物', kind: 'image', prompt: '无关节点原词，不应作为当前版本', position: { x: 0, y: 60 } },
    ], []), [prompt, original])
    if (agent === 'workbuddy') {
      const picker = page.getByRole('button', { name: '选择本机智能体', exact: true })
      await picker.click()
      if (!await page.getByRole('dialog', { name: '选择本机智能体' }).isVisible()) await picker.click()
      await page.getByRole('dialog', { name: '选择本机智能体' }).getByRole('button', { name: 'WorkBuddy', exact: true }).click()
    } else if (await page.getByRole('button', { name: 'Hermes 模式', exact: true }).getAttribute('aria-pressed') !== 'true') {
      await page.getByRole('button', { name: 'Hermes 模式', exact: true }).click()
    }
    const input = page.getByRole('textbox', { name: '画布助手输入' })
    const send = async text => { await input.fill(text); await page.getByRole('button', { name: '发送', exact: true }).click() }
    await send('妮刻娅太丑了，而且我要得是真人电影')
    const requests = agent === 'workbuddy' ? 'requests' : 'hermesRequests'
    await page.waitForFunction(key => nativeCanvasAudit[key].length === 1, requests, { timeout: 10000 }).catch(async error => {
      throw new Error(agent + ': ' + await page.locator('body').innerText(), { cause: error })
    })
    const first = await page.evaluate(key => nativeCanvasAudit[key][0], requests)
    assert.equal(first.assetFeedback, 'readOnly')
    assert.ok(assetReference(first).includes(prompt))
    assert.ok(assetReference(first).includes(original))
    await page.getByRole('note', { name: '已读取原提示词' }).waitFor()
    if (agent === 'workbuddy') {
      assert.equal(first.agent, 'workbuddy')
      const question = { id: 'beauty', prompt: '保留十八世纪亚麻礼服，你想要哪种眼神？', options: [
        { id: 'a', label: '沉静，目光收敛', value: '眼神沉静，沿用烛光和原服饰。' },
        { id: 'b', label: '明快，眉眼舒展', value: '眉眼舒展，表情更灵动。' },
      ] }
      await page.evaluate(question => {
        nativeCanvasFixture.emit({ type: 'canvas-activity', activity: { id: 'ask', kind: 'question', question, status: 'done', label: '选择方向', toolName: 'oxlyc_ask_user' } })
        nativeCanvasFixture.emit({ type: 'result', result: { text: '原词的十八世纪法国、亚麻礼服和烛光确定了时代与摄影质感。' } })
      }, question)
      await page.getByRole('button', { name: '沉静，目光收敛' }).click()
    } else {
      await page.evaluate(() => nativeCanvasFixture.finishHermes('先沿用原词中的法国时代背景。'))
      await page.getByText('先沿用原词中的法国时代背景。', { exact: true }).waitFor()
      assert.equal(await page.locator('.canvas-chat__question-options').count(), 0)
      await send('请把画布节点「妮刻娅-3」的提示词重新写一版，保留礼服，眼神更坚定，别磨皮。')
    }
    await page.waitForFunction(key => nativeCanvasAudit[key].length === 2, requests)
    const second = await page.evaluate(key => nativeCanvasAudit[key][1], requests)
    if (agent === 'workbuddy') {
      assert.match(second.message, /眼神沉静，沿用烛光和原服饰/u)
      assert.deepEqual(second.clarification, [{ request: first.message, question: '保留十八世纪亚麻礼服，你想要哪种眼神？' }])
      const source = assetReference(second)
      assert.ok(source.includes(prompt))
      assert.ok(source.includes(original))
      assert.doesNotMatch(source, /无关节点原词/u)
    } else {
      assert.equal(second.assetFeedback, 'prompt')
      assert.ok(assetReference(second).includes(prompt))
    }

    const finishTurn = text => page.evaluate(([agent, text]) => {
      if (agent === 'workbuddy') nativeCanvasFixture.emit({ type: 'result', result: { text } })
      else nativeCanvasFixture.finishHermes(text)
    }, [agent, text])
    await finishTurn('已给出该版提示词。')
    await page.getByRole('button', { name: '停止回复', exact: true }).waitFor({ state: 'hidden' })
    await send('妮刻娅的造型太假了，先给几个修改方向。')
    await page.waitForFunction(key => nativeCanvasAudit[key].length === 3, requests)
    const consultation = await page.evaluate(key => nativeCanvasAudit[key][2], requests)
    assert.equal(consultation.assetFeedback, 'readOnly')
    assert.ok(assetReference(consultation).includes(prompt))
    if (agent === 'workbuddy') await page.evaluate(() => nativeCanvasFixture.emit({ type: 'steer-availability', available: true }))
    else await page.evaluate(() => nativeCanvasFixture.emitHermes({ type: 'steer-ready', ready: true }))
    const clarification = '我问你的是原图是哪个，你能显示出来给我看么？'
    await send(clarification)
    await page.getByRole('button', { name: '立即发送', exact: true }).click()
    await page.locator('.canvas-assistant__messages').getByText(clarification, { exact: true }).waitFor()
    assert.deepEqual(await page.evaluate(() => nativeCanvasAudit.steers.map(s => s.text)), [clarification])
    assert.equal(await page.evaluate(key => nativeCanvasAudit[key].length, requests), 3)
    await finishTurn('原图是妮刻娅-3。')
    await page.getByText('原图是妮刻娅-3。', { exact: true }).waitFor()
    assert.equal(await page.locator('.canvas-chat__question-options').count(), 0, 'plain answers must not cause preset questions')

    // The scene is only in the library. The selected video is not the user's rewrite target.
    await page.evaluate(() => {
      const asset = { id: 'scene-restroom', category: 'scene', name: '洗手间', canonicalName: '洗手间', sourceName: '洗手间',
        prompt: '灰色墙砖，白色顶灯照亮水池。', sourcePrompt: '灰色墙砖，白色顶灯照亮水池。', subject: '', subjectId: '',
        variant: '', scope: '', isLead: false, archived: false, usages: [], dependencies: [], states: [] }
      const corridor = { ...asset, id: 'scene-hall', name: '走廊', sourceName: '走廊', canonicalName: '走廊', prompt: '白墙与扶手' }
      const doc = { version: 1, library: { version: 1, title: '隔离测试', assets: [asset, corridor], scenes: [] }, generation: {}, layout: {} }
      nativeCanvasAudit.libraryReads = []
      nativeCanvasAudit.libraryWrites = []
      window.oxlycDesktop.dramaAssets = {
        read: async project => { nativeCanvasAudit.libraryReads.push(project); return { revision: 3, document: structuredClone(doc) } },
        write: async (...args) => { nativeCanvasAudit.libraryWrites.push(args); throw new Error('Unexpected library change') },
      }
      nativeCanvasFixture.seedCanvas([{ id: 'video-01', kind: 'video', title: '第一镜', prompt: '无关视频词', position: { x: 1, y: 1 } }], [])
      nativeCanvasFixture.selectNode('video-01')
    })
    const prompts = ['洗手间的灯光太亮了', '提示词重新写', '不生成', '贴给我']
    for (const [index, text] of prompts.entries()) {
      await send(text)
      await page.waitForFunction(([key, count]) => nativeCanvasAudit[key].length === count, [requests, 4 + index])
      const request = await page.evaluate(key => nativeCanvasAudit[key].at(-1), requests)
      assert.equal(request.assetFeedback, 'cardDraft', agent + ' · ' + text)
      assert.equal(request.assetFeedbackCardId, 'scene-restroom')
      assert.match(assetReference(request), /洗手间/u, agent + ' lost the library asset during ' + text)
      assert.ok(assetReference(request).includes('灰色墙砖，白色顶灯照亮水池。'))
      assert.doesNotMatch(assetReference(request), /无关视频词/u)
      assert.equal(request.canvasId, 'canvas-one')
      assert.equal(request.projectId, 'native-fixture')
      await finishTurn('回复 ' + (index + 1))
      await page.getByRole('button', { name: '停止回复', exact: true }).waitFor({ state: 'hidden' })
    }
    await page.evaluate(agent => {
      const target = agent === 'workbuddy' ? window.oxlycDesktop.nativeCanvas : window.oxlycDesktop.agents
      const method = agent === 'workbuddy' ? 'cancel' : 'cancelChatV2'
      const cancel = target[method]
      target[method] = async (id, waitForRelease) => {
        const result = await cancel.call(target, id)
        if (waitForRelease) await new Promise(resolve => { nativeCanvasFixture.releaseStoppedTurn = resolve })
        return result
      }
    }, agent)
    await send('请把洗手间的提示词写回资产卡')
    await page.waitForFunction(key => nativeCanvasAudit[key].length === 8, requests)
    assert.equal(await page.evaluate(key => nativeCanvasAudit[key][7].assetFeedback, requests), 'cardWrite')
    for (const [index, [text, cardId]] of [
      ['不保存，把洗手间的提示词贴给我', 'scene-restroom'],
      ['把走廊的资产提示词贴给我', 'scene-hall'],
    ].entries()) {
      if (agent === 'workbuddy') await page.evaluate(() => nativeCanvasFixture.emit({ type: 'steer-availability', available: true }))
      else await page.evaluate(() => nativeCanvasFixture.emitHermes({ type: 'steer-ready', ready: true }))
      await send(text)
      const next = page.getByRole('button', { name: '停止旧轮并发送', exact: true })
      await next.click()
      await page.waitForFunction(() => typeof nativeCanvasFixture.releaseStoppedTurn === 'function')
      assert.equal(await page.evaluate(key => nativeCanvasAudit[key].length, requests), 8 + index)
      assert.equal(await next.count(), 0)
      await page.getByText('确认中', { exact: true }).waitFor()
      await page.evaluate(() => {
        nativeCanvasFixture.releaseStoppedTurn()
        delete nativeCanvasFixture.releaseStoppedTurn
      })
      await page.waitForFunction(([key, count]) => nativeCanvasAudit[key].length === count, [requests, 9 + index])
      const request = await page.evaluate(key => nativeCanvasAudit[key].at(-1), requests)
      assert.equal(request.assetFeedback, 'cardDraft')
      assert.equal(request.assetFeedbackCardId, cardId)
      assert.deepEqual(await page.evaluate(() => nativeCanvasAudit.steers.map(row => row.text)), [clarification])
    }
    if (agent === 'workbuddy') await page.evaluate(() => nativeCanvasFixture.emit({ type: 'steer-availability', available: true }))
    else await page.evaluate(() => nativeCanvasFixture.emitHermes({ type: 'steer-ready', ready: true }))
    await send('把走廊的提示词贴给我，保留白墙。')
    await page.getByRole('button', { name: '立即发送', exact: true }).click()
    await page.waitForFunction(() => nativeCanvasAudit.steers.at(-1)?.text === '把走廊的提示词贴给我，保留白墙。')
    assert.equal(await page.evaluate(key => nativeCanvasAudit[key].length, requests), 10)
    await finishTurn('已把新版走廊提示词贴在聊天中。')
    const audit = await page.evaluate(() => ({ reads: nativeCanvasAudit.libraryReads, writes: nativeCanvasAudit.libraryWrites,
      approvals: nativeCanvasAudit.approvals, videoPrompt: nativeCanvasFixture.canvasState().nodes.find(n => n.id === 'video-01').prompt }))
    assert.ok(audit.reads.length > 0 && audit.reads.every(id => id === 'native-fixture'))
    assert.deepEqual(audit.writes, [])
    assert.deepEqual(audit.approvals, [])
    assert.equal(audit.videoPrompt, '无关视频词')
    await page.evaluate(() => sessionStorage.clear())
  }
  console.log('Verified WorkBuddy and Hermes preserve the asset and read-only scope over four turns, wait for release when changing write permissions or target, and steer same-target clarifications.')
})
