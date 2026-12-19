/* global hoverTest, document */
import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

// Both real stores and the scene switcher are mounted here, with no Electron bridge.
await withProductionFixture('tests/ux/hover-media-preview.fixture.tsx', 'canvas-multi-delete', async (page, { base }) => {
  await page.setViewportSize({ width: 1900, height: 1160 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc:canvas:composer-pinned', 'false')
    localStorage.setItem('oxlyc-workbench-last-active-project-v1', 'hover-test')
  })
  await page.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort())
  await page.goto(base + '?media=/image')
  const node = id => page.locator('.generation-canvas-v2-node[data-node-id="' + id + '"]')
  await node('image').waitFor()
  await page.evaluate(() => {
    const snapshot = (scene, count) => {
      const nodes = Object.entries({ shots: count, cast: 3, prop: 2 }).flatMap(([categoryId, size]) =>
        Array.from({ length: size }, (_, i) => {
          // Deliberately reuse IDs in both scenes. The content must stay independent.
          const id = categoryId + '-' + i
          return {
            id, categoryId, kind: 'image', title: scene + ' ' + id, status: 'success', prompt: '',
            position: { x: 160 + (i % 5) * 320, y: 180 + Math.floor(i / 5) * 240 },
            size: { width: 230, height: 138 }, meta: { imageWidth: 1, imageHeight: 1, imageAspectRatio: 1, previewHeight: 138, userResized: true, crewSourcePrompt: '' },
            result: { id: scene + id, type: 'image', width: 1, height: 1, url: '/image/' + scene + id + '.png', createdAt: i + 1 },
          }
        }))
      const edges = ['shots', 'cast', 'prop'].map(category => ({
        id: category, source: category + '-0', target: category + '-1', order: 0,
      }))
      return { nodes, edges, groups: [], selectedNodeIds: [] }
    }
    const canvases = hoverTest.canvases.getState().canvases.map((entry, i) => ({
      ...entry, snapshot: snapshot(entry.name, i === 0 ? 20 : 4),
    }))
    hoverTest.canvases.setState({ canvases })
    hoverTest.store.getState().restoreSnapshot(canvases[0].snapshot)
  })
  await node('shots-0').waitFor()
  const graph = () => page.evaluate(() => {
    const { nodes, edges, groups } = hoverTest.store.getState()
    const { canvases, activeCanvasId } = hoverTest.canvases.getState()
    const other = canvases.find(entry => entry.id !== activeCanvasId).snapshot
    return JSON.parse(JSON.stringify({ nodes, edges, groups, activeCanvasId, other }))
  })
  const selected = () => page.evaluate(() => hoverTest.store.getState().selectedNodeIds)
  const category = async id => {
    await page.locator('.canvas-category-item[data-category-id="' + id + '"]').click()
    await node(id + '-0').waitFor()
  }
  const clickNode = (id, ...modifiers) => node(id).click({ position: { x: 45, y: 45 }, modifiers })
  const removeAndUndo = async (ids, menu = false) => {
    const before = await graph()
    if (menu) {
      await node(ids[0]).click({ button: 'right', position: { x: 45, y: 45 } })
      await page.locator('[data-node-visual-tag-menu]').getByRole('menuitem', { name: '从画布移除', exact: true }).click()
    } else await page.keyboard.press('Delete')
    const after = await graph()
    assert.deepEqual(after.nodes.map(n => n.id), before.nodes.filter(n => !ids.includes(n.id)).map(n => n.id), 'Only the intended nodes are removed')
    assert.deepEqual(after.edges, before.edges.filter(e => !ids.includes(e.source) && !ids.includes(e.target)))
    for (const group of before.groups) {
      assert.deepEqual(after.groups.find(g => g.id === group.id)?.nodeIds, group.nodeIds.filter(id => !ids.includes(id)))
    }
    assert.deepEqual(after.other, before.other)
    await page.keyboard.press('Control+z')
    const restored = await graph()
    assert.deepEqual(restored.nodes.map(n => n.id), before.nodes.map(n => n.id), 'One undo restores every removed node')
    assert.deepEqual(restored, before, 'The restored nodes and all connections match the original graph')
  }

  const shots = Array.from({ length: 20 }, (_, i) => 'shots-' + i)
  await page.keyboard.press('Control+a')
  assert.deepEqual(await selected(), shots)
  // An editor owns both shortcuts, even with a full canvas selection behind it.
  await page.evaluate(() => {
    const field = document.createElement('textarea')
    field.id = 'editing-prompt'
    field.value = '保留画布，全选文本'
    document.body.append(field)
    field.focus()
  })
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Delete')
  assert.equal(await page.locator('#editing-prompt').inputValue(), '')
  assert.deepEqual(await selected(), shots)
  await page.locator('#editing-prompt').evaluate(field => field.remove())
  await removeAndUndo(shots)
  console.log('PASS Ctrl+A deletes 20 storyboard nodes and restores the graph in one step')

  const [first, second] = await Promise.all(shots.slice(0, 2).map(id => node(id).boundingBox()))
  await page.keyboard.down('Shift')
  await page.mouse.move(first.x - 44, first.y + 8)
  await page.mouse.down()
  await page.mouse.move(second.x + second.width / 2, second.y + second.height / 2, { steps: 6 })
  await page.locator('.generation-canvas-v2__marquee').waitFor({ timeout: 2000 })
  await page.mouse.up()
  await page.keyboard.up('Shift')
  assert.deepEqual(await selected(), shots.slice(0, 2))
  await removeAndUndo(shots.slice(0, 2))
  console.log('PASS marquee deletion and text editing isolation')

  const pair = ['shots-0', 'shots-2']
  for (const modifier of ['Shift', 'Control']) {
    await clickNode(pair[0])
    assert.notEqual(await node(pair[1]).getAttribute('data-render-mode'), 'lightweight')
    await clickNode(pair[1], modifier)
    assert.deepEqual(await selected(), pair, modifier + '+click adds a second full-quality node')
    await removeAndUndo(pair)
    console.log('PASS partial storyboard selection with ' + modifier + '+click')
  }

  await clickNode(pair[0])
  await clickNode(pair[1], 'Shift')
  await category('cast')
  await clickNode('cast-0', 'Shift')
  await clickNode('cast-2', 'Shift')
  await removeAndUndo(['cast-0', 'cast-2'])
  console.log('PASS switching categories cannot delete hidden storyboard selections')

  await category('prop')
  // The category button still has keyboard focus. Both shortcuts should reach the canvas.
  await page.keyboard.press('Control+a')
  assert.deepEqual(await selected(), ['prop-0', 'prop-1'])
  await removeAndUndo(['prop-0', 'prop-1'])
  await clickNode('prop-0')
  await clickNode('prop-1', 'Shift')
  await removeAndUndo(['prop-0', 'prop-1'], true)
  console.log('PASS context-menu batch removal and one-step undo in props')

  await category('shots')
  const main = await graph()
  await page.locator('.canvas-scene-switcher__trigger').hover()
  await page.locator('.canvas-scene-menu').getByRole('menuitem', { name: '1-2', exact: true }).click()
  await page.waitForFunction(() => hoverTest.canvases.getState().activeCanvasId === 'other')
  const subproject = await graph()
  assert.deepEqual(subproject.other.nodes, main.nodes)
  assert.deepEqual(subproject.nodes.map(n => n.title), main.other.nodes.map(n => n.title))
  await page.keyboard.press('Control+a')
  assert.deepEqual(await selected(), shots.slice(0, 4))
  await removeAndUndo(shots.slice(0, 4))
  await clickNode(pair[0])
  await clickNode(pair[1], 'Shift')
  await removeAndUndo(pair)
  await category('cast')
  await page.keyboard.press('Control+a')
  await removeAndUndo(['cast-0', 'cast-1', 'cast-2'])
  console.log('PASS subproject selection, category select-all and isolation with reused node IDs')

  await category('shots')
  await page.evaluate(() => {
    const state = hoverTest.store.getState()
    const nodes = state.nodes.map(n => n.id === 'shots-1' ? { ...n, locked: true } : n)
    const groups = [
      { id: 'visible', name: '部分锁定', nodeIds: ['shots-0', 'shots-1'] },
      { id: 'hidden', name: '收起的分组', nodeIds: ['shots-3'], collapsed: true },
    ].map(group => ({ ...group, categoryId: 'shots', createdAt: 1, updatedAt: 1 }))
    state.restoreSnapshot({ nodes, groups, edges: state.edges, selectedNodeIds: [] })
  })
  await node('shots-3').waitFor({ state: 'detached' })
  await page.keyboard.press('Control+a')
  await removeAndUndo(pair)
  console.log('PASS locked and collapsed nodes survive select-all deletion, including partial group cleanup and undo')
})
