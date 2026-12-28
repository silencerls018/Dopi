import assert from 'node:assert/strict'
import { currentSceneName } from './helpers/canvasScenes.mjs'

// Run separately with node tests/ux/assistant-scene-canvas-desktop.e2e.mjs --cross-canvas-prompts.
export async function verifyCrossCanvasPrompts(app) {
  const page = await app.firstWindow()
  const projectId = 'assistant-cross-canvas'
  await page.waitForFunction(() => !!document.getElementById('root') && !!window.oxlycDesktop?.projects)
  await page.evaluate(async projectId => {
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    localStorage.setItem('oxlyc:canvas-assistant:v1:' + JSON.stringify([projectId, 'canvas-01a']),
      JSON.stringify({ mode: 'native', agent: 'workbuddy', modelsByAgent: { workbuddy: 'qa' } }))
    const scenes = ['01A', '01B', '01C'].map(name => {
      const node = { id: name === '01A' ? 'origin-shot' : 'shared-shot', kind: 'video', categoryId: 'shots',
        title: '雨夜入场', prompt: name + ' 的原始镜头。', position: { x: 180, y: 130 } }
      const nodes = [node]
      if (name === '01B') nodes.push({ ...node, id: 'unique-01b', title: '落雨空镜', prompt: '空镜原稿。', position: { x: 820, y: 130 } })
      return { id: 'canvas-' + name.toLowerCase(), name, createdAt: 1, updatedAt: 1, snapshot: { nodes, groups: [], edges: [] } }
    })
    await window.oxlycDesktop.projects.create({ id: projectId, name: '跨画布修词验收', version: 2,
      payload: { generationCanvas: scenes[0].snapshot, activeGenerationCanvasId: scenes[0].id, generationCanvases: scenes } })
    location.hash = '/studio?projectId=' + projectId
  }, projectId)
  await page.reload()
  const originNode = page.locator('[data-node-id="origin-shot"]')
  const active = currentSceneName(page)
  await originNode.first().waitFor({ timeout: 45000 })
  assert.equal(await active.innerText(), '01A')
  const launcher = page.locator('.generation-canvas-v2-assistant__launcher')
  if (await launcher.isVisible()) await launcher.click()
  const request = '请只修改 01B 已有的雨夜入场视频节点。'
  await page.getByRole('textbox', { name: '画布助手输入' }).fill(request)
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await page.locator('.canvas-chat__waiting').getByText('WorkBuddy 等待测试回包', { exact: true }).waitFor()
  assert.deepEqual(await app.evaluate(() => global.connectWorkBuddyTools()), { projectId, canvasId: 'canvas-01a' })
  await active.evaluate(label => {
    const names = new Set([label.textContent])
    const observer = new MutationObserver(() => names.add(label.textContent))
    observer.observe(label, { childList: true, characterData: true, subtree: true })
    window.readRoutingTestNames = () => { observer.disconnect(); return [...names] }
  })
  const call = (name, args) => app.evaluate(async (_, { name, args }) => {
    const reply = await global.pendingWorkBuddy.tools.callTool(name, args)
    if (reply.isError) throw Error(reply.content[0].text)
    return JSON.parse(reply.content[0].text)
  }, { name, args })
  const revised = '雨中，摄影机跟随队长推开 01B 的更衣室门。'
  try {
    const located = await call('oxlyc_scene_canvas', { action: 'list', scene: '01B' })
    assert.equal(located.activeCanvasId, 'canvas-01a')
    const entry = located.entries.find(row => row.kind === 'video' && row.title === '雨夜入场')
    assert.equal(entry?.id, 'shared-shot')
    const target = { targetCanvasId: located.canvasId, nodeId: entry.id }
    assert.equal(target.targetCanvasId, 'canvas-01b')
    const unique = await call('oxlyc_read_canvas', { nodeId: located.entries.find(row => row.title === '落雨空镜').id })
    assert.equal(unique.prompt, '空镜原稿。')
    assert.equal(unique.targetCanvasId, located.canvasId)
    assert.equal(unique.canvasName, '01B')
    await assert.rejects(call('oxlyc_read_canvas', { nodeId: unique.nodeId, targetCanvasId: 'canvas-01a' }), /01A.*找不到节点.*unique-01b/u)
    await assert.rejects(call('oxlyc_set_node_prompt', { nodeId: unique.nodeId, prompt: '未经核对的跨画布写入' }), /尚未核对/u)
    await assert.rejects(call('oxlyc_read_canvas', { nodeId: target.nodeId }), /targetCanvasId|多张画布|多个画布/u)
    const read = await call('oxlyc_read_canvas', target)
    assert.equal(read.prompt, '01B 的原始镜头。')
    assert.equal(read.targetCanvasId, target.targetCanvasId)
    assert.equal(read.complete, true)
    assert.ok(read.version)
    assert.equal(await active.innerText(), '01A')
    await call('oxlyc_resolve_canvas_request', { userQuote: request, target: '01B 雨夜入场', effects: ['edit'], nodeIds: [target.nodeId] })
    const written = await call('oxlyc_set_node_prompt', { ...target, version: read.version, prompt: revised })
    assert.equal(written.targetCanvasId, target.targetCanvasId)
    assert.equal(written.changed, true)
    await assert.rejects(call('oxlyc_set_node_prompt', { ...target, version: read.version, prompt: '过期修改' }), /version|变化|更新|版本|冲突/u)
    const after = await call('oxlyc_read_canvas', target)
    assert.equal(after.prompt, revised)
    assert.notEqual(after.version, read.version)
    for (const [scene, expected] of [['01A', '01A 的原始镜头。'], ['01C', '01C 的原始镜头。']]) {
      const other = await call('oxlyc_scene_canvas', { action: 'list', scene })
      const node = await call('oxlyc_read_canvas', { targetCanvasId: other.canvasId, nodeId: other.entries[0].id })
      assert.equal(node.prompt, expected)
    }
    const record = await page.evaluate(id => window.oxlycDesktop.projects.read(id), projectId)
    assert.equal(record.payload.activeGenerationCanvasId, 'canvas-01a')
    assert.deepEqual(record.payload.generationCanvases.map(canvas => [canvas.name, canvas.snapshot.nodes.map(n => [n.id, n.prompt])]), [
      ['01A', [['origin-shot', '01A 的原始镜头。']]],
      ['01B', [['shared-shot', revised], ['unique-01b', '空镜原稿。']]],
      ['01C', [['shared-shot', '01C 的原始镜头。']]],
    ])
    assert.equal(await active.innerText(), '01A')
    assert.ok(await originNode.first().isVisible())
    assert.equal(await page.locator('[data-node-id="shared-shot"]').count(), 0)
    assert.deepEqual(await page.evaluate(() => window.readRoutingTestNames()), ['01A'])
  } finally {
    await app.evaluate(() => {
      global.pendingWorkBuddy.endTools()
      global.pendingWorkBuddy.finish('跨场修订已结束。')
    })
  }
  await page.getByText('跨场修订已结束。', { exact: true }).waitFor()
  const receipt = page.locator('.canvas-chat__result[data-reference-id="shared-shot"]')
  await receipt.click()
  await active.filter({ hasText: /^01B$/ }).waitFor()
  const selected = page.locator('[data-node-id="shared-shot"][data-selected="true"]')
  await selected.first().getByText(revised, { exact: true }).first().waitFor()
  console.log('PASS · 01A 助手读写并复核 01B，保护 01C 同 ID 原稿，点击回执才切至 01B 并选中修订镜头')
}
