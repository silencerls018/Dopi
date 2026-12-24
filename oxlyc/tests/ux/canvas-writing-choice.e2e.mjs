import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { require as loadTs } from 'tsx/cjs/api'
import { withProductionFixture } from './productionFixture.mjs'

const { beginCanvasAssistantTurn, scopedCanvasParams, observeCanvasAssistantCall, presentCanvasWritingChoice, canvasWritingSelection } =
  loadTs('../../electron/capabilityCore/canvasAssistantScope.ts', import.meta.url)

// Supply only the installed catalog. The real host must produce the card and the
// renderer must preserve it through the same receipt path as a desktop request.
const choices = [
  { name: 'cinematic-director', displayName: '电影摄影指导', description: '电影摄影、布光与镜头语言', id: 'writing-dir:' + 'a'.repeat(64), source: '写词目录' },
  { name: 'ksrmj', description: '人物、场景和道具的中英文提示词', id: 'writing-dir:' + 'b'.repeat(64), source: '写词目录' },
  { name: 'midjourney-prompt-2.0', fileName: 'MJ 提示词生成 v2.0.zip', id: 'writing-dir:' + 'c'.repeat(64), source: '写词目录' },
  ...['DOPI 视频节点提示词模板 v3', 'neon-noir-film-stills', 'create-royal-jewel-images', 'cinematic-world-prompts',
    'DOPI 视频节点提示词模板 v3.1 运镜描述版', 'crimson-stage-editorial', 'afternoon-glints', 'crimson-stage-editorial']
    .map(name => ({ name, id: 'user:' + randomUUID(), source: '画布技能库' })),
  { name: '按总表规则写词', id: '', source: '总表' },
]

async function writingActivity(attachment) {
  const scope = { projectId: 'native-fixture', canvasId: 'canvas-one' }
  const events = []
  const release = beginCanvasAssistantTurn(scope, event => events.push(event))
  try {
    const method = attachment ? 'drama.analysis' : 'drama.rewritePrompts'
    const params = scopedCanvasParams(scope, method, { action: attachment ? 'start' : 'read' })
    await observeCanvasAssistantCall(scope, method, params, async () => presentCanvasWritingChoice(params, method, {
      status: 'writing_skill_required', choices, projectDefault: choices[0].id, hasWritingSelection: true,
      ...(attachment && { sourceDocument: { attachmentId: attachment.id, title: attachment.fileName } }),
    }))
    const receipt = events.at(-1)
    assert.equal(receipt.kind, 'question', 'A long writing catalog must not become a text notice')
    assert.equal(receipt.question.options.length, attachment ? 13 : 12)
    return receipt
  } finally { release() }
}

await withProductionFixture('tests/ux/canvas-writing-choice.fixture.tsx', 'canvas-writing-choice', async (page, { base, output }) => {
  const request = '请拆解这次上传的剧本，整理全剧资产。'
  for (const hermes of [false, true]) {
    await page.setViewportSize({ width: hermes ? 1100 : 440, height: 820 })
    await page.goto(base + (hermes ? '?receipts=1&theme=light' : '?receipts=1&theme=dark'))
    const mode = page.getByRole('button', { name: hermes ? 'Hermes 模式' : '选择本机智能体', exact: true })
    if (await mode.getAttribute('aria-pressed') !== 'true') await mode.click()
    await page.evaluate(width => nativeCanvasFixture.resize(width), hermes ? 600 : 320)
    const opening = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: '添加文件', exact: true }).click()
    await (await opening).setFiles({ name: '剧本.md', mimeType: 'text/markdown', buffer: Buffer.from('第一场，内景。') })
    await page.locator('[data-attachment-status="ready"]').waitFor()
    await page.getByRole('textbox', { name: '画布助手输入' }).fill(request)
    await page.getByRole('button', { name: '发送', exact: true }).click()
    const stream = hermes ? 'hermesRequests' : 'requests'
    await page.waitForFunction(key => nativeCanvasAudit[key].length === 1, stream)
    assert.ok((await page.evaluate(() => window.savedSceneNames)).includes('1-1'))
    const activity = await writingActivity(await page.evaluate(key => nativeCanvasAudit[key][0].attachments[0], stream))
    await page.evaluate(({ activity, hermes }) => {
      const event = { type: 'canvas-activity', activity }
      const text = '写词目录里可以选择规则。本次仅处理第一场。'
      if (hermes) {
        nativeCanvasFixture.emitHermes(event)
        nativeCanvasFixture.finishHermes(text)
      } else {
        nativeCanvasFixture.emit(event)
      }
    }, { activity, hermes })
    const { prompt, options } = activity.question
    const card = page.getByRole('region', { name: prompt, exact: true })
    const search = card.getByRole('searchbox', { name: '搜索写词规则' })
    const analysis = card.getByRole('button', { name: /只拆清单/ })
    const defaultWriter = card.getByRole('button', { name: '电影摄影指导', exact: true })
    await search.waitFor()
    if (!hermes) {
      // A click can arrive while the model is still finishing its current turn.
      await card.getByRole('button', { name: '按总表规则写词', exact: true }).click()
      const queued = page.getByRole('region', { name: '排队消息' })
      await queued.getByText('按总表规则写词', { exact: true }).waitFor()
      assert.doesNotMatch(await queued.innerText(), /promptSkill|attachmentId/)
      assert.equal(await queued.getByRole('button', { name: '修改' }).count(), 0)
      await queued.getByRole('button', { name: '取消选择' }).click()
      await search.waitFor()
      assert.equal(await page.evaluate(() => nativeCanvasAudit.requests.length), 1)
      await page.evaluate(() => nativeCanvasFixture.emit({ type: 'result', result: { text: '写词目录里可以选择规则。本次仅处理第一场。' } }))
    }
    const original = page.getByText('写词目录里可以选择规则。本次仅处理第一场。', { exact: true })
    const disclosure = page.getByText('查看助手原回复', { exact: true })
    await disclosure.waitFor()
    assert.equal(await original.isVisible(), false)
    await disclosure.click()
    await original.waitFor()
    await disclosure.click()
    await original.waitFor({ state: 'hidden' })
    await card.getByText(/全剧资产拆解.*剧本\.md/).waitFor()
    await defaultWriter.getByText('项目默认').waitFor()
    assert.equal(await card.getByRole('group', { name: '写词目录' }).getByRole('button').count(), 3)
    assert.equal(await card.getByRole('group', { name: '画布技能库' }).getByRole('button').count(), 8)
    assert.equal(await card.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true)
    assert.equal(new Set(options.map(option => option.label)).size, 13)
    for (const { label } of options) assert.ok(await card.getByRole('button', { name: label, exact: true }).isEnabled())
    await card.screenshot({ path: path.join(output, hermes ? 'wide.png' : 'narrow.png') })
    if (!hermes) {
      await page.setViewportSize({ width: 1100, height: 900 })
      await page.evaluate(() => nativeCanvasFixture.resize(600))
      await card.screenshot({ path: path.join(output, 'dark.png') })
      await page.setViewportSize({ width: 440, height: 820 })
      await page.evaluate(() => nativeCanvasFixture.resize(320))
    }
    await card.getByRole('button', { name: options[10].label, exact: true }).click({ trial: true })
    await search.fill('布光')
    assert.ok(await defaultWriter.isVisible())
    assert.equal(await card.getByRole('group').getByRole('button').count(), 1)
    await card.getByRole('button', { name: '清空搜索' }).click()
    assert.equal(await search.inputValue(), '')
    await search.fill('没有此规则')
    await card.getByText('没有匹配的写词规则').waitFor()
    assert.ok(await card.getByRole('button', { name: '按总表规则写词', exact: true }).isEnabled())
    assert.ok(await analysis.isEnabled())
    const chosen = hermes ? options.find(option => option.id === 'analysis') : options[10]
    if (hermes) await analysis.click()
    else {
      await search.fill('CRIMSON')
      assert.equal(await card.getByRole('button', { name: /crimson-stage-editorial/ }).count(), 2)
      await card.screenshot({ path: path.join(output, 'duplicates.png') })
      for (const { label } of [options[8], options[10]]) {
        const rule = card.getByRole('button', { name: label, exact: true })
        const number = rule.getByText(label.slice(label.lastIndexOf('·')), { exact: true })
        await number.waitFor()
        assert.ok(await number.evaluate(el => {
          const rect = el.getBoundingClientRect()
          const button = el.closest('button').getBoundingClientRect()
          return rect.width > 0 && rect.left >= button.left && rect.right <= button.right && el.scrollWidth <= el.clientWidth + 1
        }), 'The distinguishing number must be visible in a narrow panel')
      }
      await card.getByRole('button', { name: chosen.label, exact: true }).click()
    }
    await page.waitForFunction(key => nativeCanvasAudit[key].length === 2, stream)
    const [first, second] = await page.evaluate(key => nativeCanvasAudit[key], stream)
    assert.ok(first.attachments[0].id)
    assert.equal(second.priorDocuments[0].id, first.attachments[0].id)
    const sent = second.prompt ?? second.message
    assert.ok(sent.includes(chosen.value))
    if (hermes) assert.ok(!sent.includes('promptSkill='))
    else {
      assert.ok(sent.includes('promptSkill=' + JSON.stringify(choices[10].id)))
      assert.ok(!sent.includes(choices[8].id))
    }
    await page.evaluate(hermes => {
      const text = '已收到这次选择。'
      if (hermes) nativeCanvasFixture.finishHermes(text)
      else nativeCanvasFixture.emit({ type: 'result', result: { text } })
    }, hermes)
    await page.waitForFunction(() => sessionStorage.getItem('receipt-conversations')?.includes('已收到这次选择。'))
    await page.reload()
    await card.getByText('已选择：' + chosen.label, { exact: true }).waitFor()
    assert.equal(await card.getByRole('button').count(), 0)
    assert.doesNotMatch(await page.locator('.canvas-assistant__messages').innerText(), /promptSkill|attachmentId|user:[0-9a-f-]{16,}/)
    // Reopening the chat restores its history. Pasting a different script must
    // not implicitly reattach the previous writer's document.
    const pasted = '建立资产，提示词留空：1-1 车站 外\n人物：小林\n△清晨起雾。'
    await page.getByRole('textbox', { name: '画布助手输入' }).fill(pasted)
    await page.getByRole('button', { name: '发送', exact: true }).click()
    await page.waitForFunction(key => nativeCanvasAudit[key].length === 1, stream)
    const fresh = await page.evaluate(key => nativeCanvasAudit[key][0], stream)
    assert.ok((fresh.prompt ?? fresh.message).includes('清晨起雾'))
    assert.ok(!fresh.priorDocuments?.length && !fresh.attachments?.length)
    assert.ok(!JSON.stringify(fresh.clarification ?? fresh.canvasTurnContext ?? '').includes('剧本.md'))
    await page.evaluate(hermes => {
      const text = '已切换到新正文。'
      if (hermes) nativeCanvasFixture.finishHermes(text)
      else nativeCanvasFixture.emit({ type: 'result', result: { text } })
    }, hermes)
    await page.waitForFunction(() => sessionStorage.getItem('receipt-conversations')?.includes('已切换到新正文。'))
    const batch = '把资产库里没生成的场景和道具的提示词都写出来'
    await page.getByRole('textbox', { name: '画布助手输入' }).fill(batch)
    await page.getByRole('button', { name: '发送', exact: true }).click()
    await page.waitForFunction(key => nativeCanvasAudit[key].length === 2, stream)
    const writing = await writingActivity()
    await page.evaluate(({ activity, hermes }) => {
      const event = { type: 'canvas-activity', activity }
      const text = '请选择本次写词规则。'
      if (hermes) {
        nativeCanvasFixture.emitHermes(event)
        nativeCanvasFixture.finishHermes(text)
      } else {
        nativeCanvasFixture.emit(event)
        nativeCanvasFixture.emit({ type: 'result', result: { text } })
      }
    }, { activity: writing, hermes })
    await page.getByRole('region', { name: writing.question.prompt, exact: true })
      .getByRole('button', { name: 'ksrmj', exact: true }).click({ timeout: 5000 })
    await page.waitForFunction(key => nativeCanvasAudit[key].length === 3, stream, { timeout: 5000 })
    const picked = await page.evaluate(key => nativeCanvasAudit[key][2], stream)
    const scope = { projectId: 'native-fixture', canvasId: 'canvas-one' }
    const message = picked.prompt ?? picked.message
    assert.ok(message.includes(writing.question.options[1].value))
    const release = beginCanvasAssistantTurn({ ...scope, message })
    try {
      const params = scopedCanvasParams(scope, 'drama.rewritePrompts', { action: 'read' })
      assert.deepEqual(canvasWritingSelection(params), { missing: 'image', categories: ['scene', 'prop'] })
    } finally { release() }
    await page.evaluate(hermes => {
      const text = '已收到出图筛选条件。'
      if (hermes) nativeCanvasFixture.finishHermes(text)
      else nativeCanvasFixture.emit({ type: 'result', result: { text } })
    }, hermes)
    await page.waitForFunction(() => sessionStorage.getItem('receipt-conversations')?.includes('已收到出图筛选条件。'))
    console.log('PASS ' + stream + ' · writing picker preserves the image criterion and categories on the host')
    await page.evaluate(() => sessionStorage.clear())
  }
  console.log('PASS writing rule catalog: native duplicate IDs, Hermes analysis only, narrow layout, search and restored answers')
})
