import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

const original = '我想把资产库里的邀请函道具改成这个形状。也就是说，你把必要的提示词帮我以图生图的形式填写到下面，用这张图做底图，然后用豆包再给我重新生成一个'
const names = ['烫金慈善晚宴邀请函', '烫金慈善晚宴邀请函（3视图）']
const cardId = name => 'drama-prop-' + encodeURIComponent(name)
const image = {
  name: 'shape.png', mimeType: 'image/png',
  buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1cAAAAASUVORK5CYII=', 'base64'),
}

await withProductionFixture('tests/ux/canvas-native-assistant.fixture.tsx', 'canvas-card-generation', async (page, { base }) => {
  const input = page.getByRole('textbox', { name: '画布助手输入' })
  const send = async text => {
    await input.fill(text)
    await page.getByRole('button', { name: '发送', exact: true }).click()
  }
  const expectPicker = async index => {
    const options = page.locator('.canvas-assistant__messages .canvas-chat__question-options').nth(index)
    await options.locator('button:enabled').first().waitFor({ timeout: 8000 })
    assert.deepEqual((await options.getByRole('button').allTextContents()).sort(), [...names].sort())
    assert.deepEqual(await page.evaluate(() => [nativeCanvasAudit.reservations.length, nativeCanvasAudit.requests.length,
      nativeCanvasAudit.hermesRequests.length, nativeCanvasAudit.approvals.length]), [0, 0, 0, 0])
    return options
  }

  for (const agent of ['hermes', 'workbuddy']) {
    for (const ambiguous of [true, false]) {
      const restoreOldChat = ambiguous && agent === 'hermes'
      await page.goto(base + '?attachments=1' + (restoreOldChat ? '&receipts=1' : ''))
      await input.waitFor()
      const setupLibrary = () => page.evaluate(cards => {
        const unrelated = ['巨型机甲', '宇宙怪物', '伊森·科尔', '克莱尔·惠特莫尔', '宇宙深处', '崩裂的卫星']
        const assets = [...unrelated.map(name => ({ name, id: name })), ...cards].map(({ name, id }) => ({
          id, name, canonicalName: name, sourceName: name, archived: false, category: 'prop',
          prompt: name.includes('3视图') ? '三视图纸张轮廓' : '', dependencies: [], states: [],
        }))
        window.oxlycDesktop.dramaAssets = {
          read: async () => ({ revision: 1, document: { version: 1, library: { assets, scenes: [] }, layout: {}, generation: {} } }),
          write: async () => { throw new Error('No card should be modified before generation') },
        }
        nativeCanvasFixture.seedCanvas([{ id: 'unrelated', kind: 'video', title: '无关视频',
          prompt: '不应读取的其他节点提示词', position: { x: 0, y: 0 } }], [])
        nativeCanvasFixture.selectNode('unrelated')
      }, names.slice(0, ambiguous ? 2 : 1).map(name => ({ id: cardId(name), name })))
      await setupLibrary()
      if (agent === 'workbuddy') {
        const picker = page.getByRole('button', { name: '选择本机智能体', exact: true })
        const dialog = page.getByRole('dialog', { name: '选择本机智能体' })
        await picker.click()
        if (!await dialog.isVisible()) await picker.click()
        await dialog.getByRole('button', { name: 'WorkBuddy', exact: true }).click()
      } else {
        const toggle = page.getByRole('button', { name: 'Hermes 模式', exact: true })
        if (await toggle.getAttribute('aria-pressed') !== 'true') await toggle.click()
      }
      const chooser = page.waitForEvent('filechooser')
      await page.getByRole('button', { name: '添加文件', exact: true }).click()
      await (await chooser).setFiles(image)
      await page.locator('.canvas-assistant__composer [data-attachment-status="ready"]').waitFor()
      await send(original)
      const target = names[ambiguous ? 1 : 0]
      if (ambiguous) {
        await expectPicker(0)
        await send('邀请函，我说的是邀请函')
        let options = await expectPicker(1)
        if (restoreOldChat) {
          // Reproduce the two irrelevant lists persisted by the previous desktop version.
          await page.waitForFunction(() => (sessionStorage.getItem('receipt-conversations')?.match(/cardNameRequested/g) ?? []).length >= 2)
          await page.evaluate(() => {
            const saved = JSON.parse(sessionStorage.getItem('receipt-conversations'))
            const area = saved.roles['canvas-assistant'].generation
            const messages = area.threads.find(thread => thread.id === area.activeId).messages
            for (const message of messages) {
              if (message.canvasRequest) delete message.canvasRequest.parentUserId
              for (const item of message.canvasActivity ?? []) {
                if (!item.question?.promptTarget) continue
                item.question.options = Array.from({ length: 6 }, (_, n) => ({
                  label: '无关资产' + n, id: 'old-' + n, value: '所指资产卡「无关资产' + n + '」[old-' + n + ']',
                }))
              }
            }
            sessionStorage.setItem('receipt-conversations', JSON.stringify(saved))
          })
          await page.reload()
          await input.waitFor()
          await setupLibrary()
          await page.getByRole('button', { name: '无关资产0', exact: true }).last().waitFor()
          await send('我说的是邀请函')
          options = await expectPicker(2)
        }
        await options.getByRole('button', { name: target, exact: true }).click()
      }
      const stream = agent === 'hermes' ? 'hermesRequests' : 'requests'
      await page.waitForFunction(key => nativeCanvasAudit[key].length > 0, stream, { timeout: 8000 })
      const request = await page.evaluate(key => nativeCanvasAudit[key][0], stream)
      assert.equal(request.assetFeedback, 'cardGenerate')
      assert.equal(request.assetFeedbackCardId, cardId(target))
      assert.ok((request.message ?? request.prompt).includes(original))
      assert.equal(request.attachments?.length, 1)
      const [file] = request.attachments
      assert.equal(file.kind, 'image')
      assert.equal(file.fileName, image.name)
      assert.equal(file.url, 'oxlyc-local://asset/native-fixture/assets/upload/shape.png')
      const context = request.canvasTurnContext?.split('\n\n').find(part => part.startsWith('{'))
      assert.deepEqual(request.selectedNodeIds ?? JSON.parse(context).selectedNodeIds, [])
      assert.doesNotMatch(request.assetReference ?? request.canvasTurnContext, /不应读取的其他节点提示词/u)
      assert.deepEqual(await page.evaluate(() => [nativeCanvasAudit.uploaded.length,
        nativeCanvasAudit.requests.length + nativeCanvasAudit.hermesRequests.length]), [restoreOldChat ? 0 : 1, 1])
      if (!ambiguous) assert.equal(await page.locator('.canvas-chat__question-options').count(), 0)
      await page.evaluate(async ({ target, id, agent, baseUrl, ambiguous }) => {
        const api = window.oxlycDesktop.dramaAssets
        const { document } = await api.read('native-fixture')
        const old = { projectId: 'native-fixture', name: target, mediaKey: 'old', url: 'oxlyc-local://asset/native-fixture/old.png' }
        document.generation[id] = { status: 'ready', history: [old], selected: old }
        api.read = async () => ({ revision: 1, document: structuredClone(document) })
        nativeCanvasAudit.cardWrites = []
        api.write = async (projectId, revision, next) => {
          nativeCanvasAudit.cardWrites.push({ projectId, revision, next })
          api.read = async () => ({ revision: revision + 1, document: structuredClone(next) })
          return { ok: true, revision: 2 }
        }
        api.image = async (projectId, name, url) => ({ projectId, name, url, mediaKey: url === baseUrl ? 'source' : 'new' })
        const event = activity => {
          const payload = { type: 'canvas-activity', activity }
          if (agent === 'hermes') nativeCanvasFixture.emitHermes(payload)
          else nativeCanvasFixture.emit(payload)
        }
        const nodeId = 'new-image'
        const receipt = { toolName: 'oxlyc_generate', status: 'done', label: '生成素材', targetCanvasId: 'canvas-one',
          references: [{ kind: 'node', projectId: 'native-fixture', canvasId: 'canvas-one', id: nodeId }] }
        event({ ...receipt, kind: 'notice', id: 'spend', label: '生成费用提醒' })
        if (ambiguous) {
          nativeCanvasFixture.seedCanvas([{ id: nodeId, kind: 'image', title: target, position: { x: 20, y: 20 },
            prompt: '按底图调整纸张形状', references: [baseUrl], result: { type: 'image', id: 'delivered-1',
              url: 'oxlyc-local://asset/native-fixture/generated.png', createdAt: Date.now(),
              provenance: { provider: 'doubao-native-image', modelKey: 'edit', timestamp: Date.now(), prompt: '按底图调整纸张形状' } } }], [])
          event({ ...receipt, id: 'render' })
          event({ ...receipt, id: 'render' })
        }
        if (agent === 'hermes') nativeCanvasFixture.finishHermes('已完成')
        else nativeCanvasFixture.emit({ type: 'result', result: { text: '已完成' } })
      }, { target, id: cardId(target), agent, baseUrl: file.url, ambiguous })
      await page.getByRole('button', { name: '停止回复', exact: true }).waitFor({ state: 'hidden' })
      const writes = await page.evaluate(() => nativeCanvasAudit.cardWrites)
      assert.equal(writes.length, ambiguous ? 1 : 0, 'only a real image receipt should save a single candidate')
      if (!ambiguous) {
        await page.getByText('已收到费用提醒，但没有收到新图片节点的完成回执。', { exact: false }).waitFor({ timeout: 6000 })
        // "定位资产卡" legitimately finishes before generation. Check the actual response, including any streamed segments.
        const replies = await page.locator('.canvas-chat__message[data-role="assistant"] .canvas-chat__body').allTextContents()
        assert.doesNotMatch(replies.join('\n'), /已完成/u)
      }
      if (ambiguous) {
        const [{ projectId, revision, next }] = writes
        assert.equal(projectId, 'native-fixture')
        assert.equal(revision, 1)
        assert.deepEqual(Object.keys(next.generation), [cardId(target)])
        const record = next.generation[cardId(target)]
        assert.equal(record.selected.mediaKey, 'old')
        assert.deepEqual(record.history.map(item => item.mediaKey), ['new', 'old'])
        assert.equal(record.sourcesByImage.new[0].mediaKey, 'source')
        assert.equal(record.writingByImage.new.prompt, '按底图调整纸张形状')
        await page.evaluate(() => nativeCanvasFixture.selectNode('new-image'))
        const questions = page.locator('.canvas-chat__question-options')
        const previousQuestions = await questions.count()
        const feedback = '颜色不要变啊，文字都是英文，我靠'
        await send(feedback)
        await page.waitForFunction(key => nativeCanvasAudit[key].length >= 2, stream, { timeout: 8000 })
        const followup = await page.evaluate(key => nativeCanvasAudit[key][1], stream)
        assert.equal(followup.message ?? followup.prompt, feedback)
        assert.equal(followup.assetFeedback, 'readOnly')
        const reply = '明白，保留原来的颜色，邀请函上的文字全部用英文。'
        await page.evaluate(({ agent, text }) => {
          if (agent === 'hermes') nativeCanvasFixture.finishHermes(text)
          else nativeCanvasFixture.emit({ type: 'result', result: { text } })
        }, { agent, text: reply })
        await page.getByText(reply, { exact: false }).waitFor({ timeout: 5000 })
        await page.getByRole('button', { name: '停止回复', exact: true }).waitFor({ state: 'hidden' })
        assert.equal(await questions.count(), previousQuestions, 'ordinary feedback must not add a paid generation question')
        assert.equal(await page.getByRole('button', { name: '保留现图', exact: true }).count(), 0)
        assert.equal(await page.evaluate(() => nativeCanvasAudit.cardWrites.length), 1)
        await send('可以啊，放到资产库里去吧，就这个了')
        await page.getByText('已将这张图设为「' + target + '」的定稿', { exact: false }).waitFor({ timeout: 5000 })
        await send('我的意思是把它放到资产库里，然后作为定稿')
        await page.getByText('这张图已经是「' + target + '」的定稿', { exact: false }).waitFor({ timeout: 5000 })
        await send('入库了吗？')
        await page.getByText('这张图是当前定稿。', { exact: false }).waitFor({ timeout: 5000 })
        const result = await page.evaluate(key => ({
          requests: nativeCanvasAudit[key].length, writes: nativeCanvasAudit.cardWrites,
        }), stream)
        assert.equal(result.requests, 2)
        assert.equal(result.writes.length, 2)
        const saved = result.writes.at(-1).next.generation[cardId(target)]
        assert.equal(saved.selected.mediaKey, 'new')
        assert.deepEqual(saved.history.map(item => item.mediaKey).sort(), ['new', 'old'])
        assert.equal(await page.getByText('另外整理布局').count(), 0)
      }
    }
  }
  console.log('PASS WorkBuddy and Hermes preserve the source image, verify candidate and final writes, and avoid duplicate writes and charges.')
})
