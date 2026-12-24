import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

const card = '烫金慈善晚宴邀请函'
const confirmation = {
  id: 'invitation-confirmation',
  prompt: '将当前选中的这张邀请函成图，替换「' + card + '」原卡配图并作为定稿加入全剧资产库？',
  options: [
    { id: 'finalize', label: '加入全剧资产库', value: '加入全剧资产库：把选中的邀请函成图替换「' + card + '」原卡配图并作为定稿' },
    { id: 'cancel', label: '暂不办理', value: '暂不办理入库或定稿' },
  ],
}

await withProductionFixture('tests/ux/canvas-native-assistant.fixture.tsx', 'canvas-library-confirmation', async (page, { base }) => {
  const input = page.getByRole('textbox', { name: '画布助手输入' })
  const send = async text => {
    await input.fill(text)
    await page.getByRole('button', { name: '发送', exact: true }).click()
  }
  const idle = () => page.getByRole('button', { name: '停止回复', exact: true }).waitFor({ state: 'hidden', timeout: 5000 })
  for (const agent of ['workbuddy', 'hermes']) for (const change of ['none', 'selection', 'replacement', 'unrelated']) {
    await page.goto(base + '?attachments=1')
    await input.waitFor()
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
    const stream = agent === 'hermes' ? 'hermesRequests' : 'requests'
    await page.evaluate(({ card, agent }) => {
      const projectId = 'native-fixture'
      const url = 'oxlyc-local://asset/native-fixture/invitation.png'
      const assets = [card, card + '（3视图）', '铜制钥匙'].map((name, i) => ({
        id: ['prop', 'sheet', 'key'][i], name, canonicalName: name, sourceName: name, category: 'prop',
        archived: false, dependencies: [], states: [], prompt: '',
      }))
      const old = { projectId, name: card, mediaKey: 'old', url: 'oxlyc-local://asset/native-fixture/old.png' }
      let doc = { version: 1, library: { assets, scenes: [] }, layout: {},
        generation: { prop: { status: 'ready', selected: old, history: [old] } } }
      let revision = 7
      nativeCanvasAudit.cardWrites = []
      nativeCanvasAudit.cardReads = 0
      nativeCanvasFixture.concurrentEdit = change => {
        if (change === 'selection') {
          const other = { ...old, mediaKey: 'other', url: 'oxlyc-local://asset/native-fixture/other.png' }
          doc.generation.prop = { status: 'ready', selected: other, history: [other, old] }
        } else if (change === 'replacement') {
          doc.library.assets[0] = { ...doc.library.assets[0], id: 'newprop' }
          doc.generation.newprop = doc.generation.prop
          delete doc.generation.prop
        } else if (change === 'unrelated') doc.library.assets[2].prompt = '保留其他窗口的修改'
        revision++
      }
      window.oxlycDesktop.dramaAssets = {
        read: async () => {
          nativeCanvasAudit.cardReads++
          return { revision, document: structuredClone(doc) }
        },
        write: async (id, expected, next) => {
          if (id !== projectId || expected !== revision) throw new Error('Wrong project or stale write')
          doc = structuredClone(next)
          nativeCanvasAudit.cardWrites.push(doc)
          return { ok: true, revision: ++revision }
        },
        image: async (id, name, source) => {
          if (source !== url || id !== projectId) throw new Error('Wrong image')
          return { projectId, name, url, mediaKey: 'new' }
        },
      }
      // This image predates the conversation. There is no title, card ID or generation receipt to guess from.
      nativeCanvasFixture.seedCanvas([{ id: 'approved', kind: 'image', title: '', position: { x: 0, y: 0 },
        result: { type: 'image', id: 'version-1', createdAt: Date.now(), url } }], [])
      nativeCanvasFixture.selectNode('approved')
      if (agent === 'workbuddy') nativeCanvasFixture.connectPromptNode('approved')
    }, { card, agent })
    await send('核对这个邀请函的资产卡')
    await page.waitForFunction(key => nativeCanvasAudit[key].length === 1, stream, { timeout: 6000 })
    const request = await page.evaluate(key => nativeCanvasAudit[key][0], stream)
    const context = request.canvasTurnContext?.split('\n\n').find(part => part.startsWith('{'))
    assert.deepEqual(request.selectedNodeIds ?? JSON.parse(context).selectedNodeIds, ['approved'])
    await page.evaluate(({ agent, question }) => {
      const activity = { id: 'ask', kind: 'question', toolName: 'oxlyc_ask_user', label: '等待你的选择', status: 'done', question }
      const text = '请确认是否将这张邀请函设为定稿。'
      if (agent === 'hermes') {
        nativeCanvasFixture.emitHermes({ type: 'canvas-activity', activity })
        nativeCanvasFixture.finishHermes(text)
      } else {
        nativeCanvasFixture.emit({ type: 'canvas-activity', activity })
        nativeCanvasFixture.emit({ type: 'result', result: { text } })
      }
    }, { agent, question: confirmation })
    await idle()
    const confirm = page.getByRole('button', { name: '加入全剧资产库', exact: true })
    await confirm.waitFor({ state: 'visible', timeout: 5000 })
    assert.equal(await page.evaluate(() => nativeCanvasAudit.cardWrites.length), 0, 'displaying the question must not authorize a write')
    if (change !== 'none') await page.evaluate(edit => nativeCanvasFixture.concurrentEdit(edit), change)
    await confirm.click({ timeout: 5000 })
    await idle()
    const writes = await page.evaluate(() => nativeCanvasAudit.cardWrites)
    if (change === 'selection' || change === 'replacement') {
      assert.equal(writes.length, 0, agent + ' accepted stale confirmation after ' + change)
      await page.getByText(/已(?:变更|更新|变化|发生变化)/u).last().waitFor({ timeout: 5000 })
      assert.equal(await page.evaluate(() => nativeCanvasAudit.requests.length + nativeCanvasAudit.hermesRequests.length), 1)
      console.log('PASS ' + agent + ' · stale confirmation refused after ' + change)
      continue
    }
    assert.equal(writes.length, 1, agent + ' · ' + (await page.locator('.canvas-chat__body').last().textContent()))
    if (change === 'unrelated') assert.equal(writes[0].library.assets.find(a => a.id === 'key').prompt, '保留其他窗口的修改')
    assert.deepEqual(Object.keys(writes[0].generation), ['prop'])
    const saved = writes[0].generation.prop
    assert.equal(saved.selected.mediaKey, 'new')
    assert.deepEqual(saved.history.map(i => i.mediaKey).sort(), ['new', 'old'])
    const before = await page.evaluate(() => nativeCanvasAudit.cardReads)
    await send('加入了么')
    await page.getByText('这张图是当前定稿。', { exact: false }).waitFor({ timeout: 5000 })
    const audit = await page.evaluate(() => {
      const { cardReads, cardWrites, requests, hermesRequests } = nativeCanvasAudit
      const { nodes, groups } = nativeCanvasFixture.canvasState()
      return { reads: cardReads, writes: cardWrites.length, calls: requests.length + hermesRequests.length,
        nodes: nodes.map(n => n.id), groups: groups.length }
    })
    assert.ok(audit.reads > before, 'the status answer must read the actual card again')
    assert.equal(audit.calls, 1)
    assert.equal(audit.writes, 1)
    assert.deepEqual(audit.nodes, ['approved'])
    assert.equal(audit.groups, 0)
    console.log('PASS ' + agent + ' · ' + change + ' · provider confirmation saves one verified final and status uses only the library')
  }
})
