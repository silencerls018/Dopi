import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

// Compare React commits instead of imposing a device-specific frame time budget.
await withProductionFixture('tests/ux/canvas-node-interactions.fixture.tsx', 'canvas-generation-refresh', async (page, { base }) => {
  await page.setViewportSize({ width: 1560, height: 980 })
  await page.goto(base)
  await page.locator('[data-node-id="node-0"]').waitFor()
  await page.evaluate(() => {
    const nodes = ['image', 'video', 'audio', 'video', 'image'].map((kind, i) => ({
      id: 'job-' + i, kind, categoryId: 'shots', title: '测试' + i, status: 'idle', prompt: '清晨的竹林',
      position: { x: i % 3 * 440 + 20, y: Math.floor(i / 3) * 430 + 20 }, size: { width: 300, height: 200 },
    }))
    const edges = [{ id: 'first', source: 'job-0', target: 'job-3', mode: 'first_frame' }]
    window.interactionTest.canvas.getState().restoreSnapshot({ nodes, edges, groups: [] })
  })
  const card = i => page.locator('[data-node-id="job-' + i + '"]')
  await Promise.all([0, 1, 2, 3, 4].map(i => card(i).waitFor()))
  assert.match(await card(3).innerText(), /等待其生成完成/)
  const changes = await page.evaluate(async () => {
    const { getState } = window.interactionTest.canvas
    const idle = document.querySelector('[data-node-id="job-4"]')
    const key = Object.keys(idle).find(name => name.startsWith('__reactProps$'))
    if (!key) throw new Error('React node props not found')
    const extraCommits = []
    const settle = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    await settle()
    const check = async (event, update, readProps = () => idle[key]) => {
      const props = readProps()
      if (!props) throw new Error('Missing React props during ' + event)
      update(getState())
      await settle()
      if (!idle.isConnected || props !== readProps()) extraCommits.push(event)
    }
    // Read the frame's committed child: React may skip DOM writes even when the preview was rebuilt.
    const preview = () => idle[key].children.find(child => child?.props?.['data-focus-body'] === 'preview')
    await check('select', state => state.selectNode('job-0'), preview)
    if (idle.dataset.selectionDimmed !== 'true') throw new Error('Unrelated card did not dim')
    await check('clear', state => state.clearSelection(), preview)
    if (idle.hasAttribute('data-selection-dimmed')) throw new Error('Dimming did not clear')
    for (const status of ['queued', 'running']) {
      await check('assistant ' + status, state => {
        const graph = structuredClone(state.readDocumentSnapshot())
        graph.nodes[0].status = status
        state.applyExternalGraph(graph)
      })
      if (document.querySelector('[data-node-id="job-0"]').dataset.status !== status) throw new Error('Missing ' + status)
    }
    for (const id of ['job-0', 'job-1', 'job-2']) {
      if (id !== 'job-0') await check(id + ' start', state => state.setNodeStatus(id, 'running'))
      for (const percent of [10, 10, 75]) {
        await check(id + ' ' + percent, state => state.setNodeProgress(id, { phase: 'generating', message: percent + '%', percent }))
        const el = document.querySelector('[data-node-id="' + id + '"] .generation-canvas-v2-node__generating-overlay')
        if (!el?.textContent.includes(percent + '%')) throw new Error('Missing progress on ' + id)
      }
    }
    await check('move', state => state.moveNode('job-0', { x: 77, y: 51 }))
    await check('result', state => state.addNodeResult('job-0', { id: 'done', type: 'image', url: '/image/done.png', createdAt: 1 }))
    return extraCommits
  })
  assert.equal(await card(0).getAttribute('data-status'), 'success')
  assert.equal(await card(0).locator('.generation-canvas-v2-node__generating-overlay').count(), 0)
  assert.equal(await card(0).evaluate(el => new DOMMatrixReadOnly(el.style.transform).e), 77)
  assert.equal(await card(3).getAttribute('data-selected'), 'false')
  assert.doesNotMatch(await card(3).innerText(), /等待其生成完成/, 'a connected video must receive its first frame')
  assert.deepEqual(changes, [], 'an unrelated mounted card must not re-render')
  assert.equal(await page.evaluate(() => window.interactionTest.audit.generationRequests), 0)
  console.log('PASS generation refresh: status, progress, move, result, first frame and selection without unrelated card commits')
})
