/* global interactionTest, window, document, DataTransfer, ClipboardEvent */
import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-node-interactions.fixture.tsx', 'canvas-node-copy', async (page, { base }) => {
  await page.setViewportSize({ width: 1600, height: 1050 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc:canvas:composer-pinned', 'false')
    localStorage.setItem('oxlyc-workbench-last-active-project-v1', 'interaction-fixture')
  })
  await page.goto(base)
  const node = id => page.locator(`.generation-canvas-v2-node[data-node-id="${id}"]`)
  const category = async id => {
    await page.locator(`.canvas-category-strip button[data-category-id="${id}"]`).click()
    await page.waitForFunction(id => interactionTest.workbench.getState().activeCategoryId === id, id)
  }
  const graph = () => page.evaluate(() => {
    const { nodes, edges, selectedNodeIds } = interactionTest.canvas.getState()
    // Undo replays the serialized graph and omits undefined object properties.
    return JSON.parse(JSON.stringify({ nodes, edges, selected: nodes.filter(n => selectedNodeIds.includes(n.id)) }))
  })
  const count = total => page.waitForFunction(total => interactionTest.canvas.getState().nodes.length === total, total, { timeout: 4000 })
  const undo = async total => { await page.keyboard.press('Control+z'); await count(total) }
  const context = async (id, name) => {
    await node(id).click({ button: 'right', position: { x: 40, y: 40 } })
    await page.locator('[data-node-visual-tag-menu]').getByRole('menuitem', { name, exact: true }).click()
  }
  await node('node-0').waitFor()
  await page.evaluate(() => {
    const store = interactionTest.canvas.getState()
    const nodes = store.nodes.map(node => ({
      ...node, categoryId: 'cast', result: { ...node.result, width: 1, height: 1 },
      meta: { ...node.meta, imageWidth: 1, imageHeight: 1, imageAspectRatio: 1 },
      history: [{ ...node.result, id: 'older-' + node.id }], references: ['reference.png'],
    }))
    const edges = [{ id: 'link', source: 'node-0', target: 'node-1', order: 0 }]
    store.restoreSnapshot({ nodes, edges, groups: [], selectedNodeIds: [] })
  })
  await category('cast')
  const original = await graph()
  await node('node-1').click({ position: { x: 40, y: 40 } })
  await page.keyboard.press('Control+c')
  assert.equal((await graph()).nodes.length, 2)
  await category('shots')
  // Do not click the canvas first. The active tab has keyboard focus immediately after a switch.
  await page.mouse.move(400, 290)
  await page.evaluate(() => document.addEventListener('paste', event => {
    const data = event.clipboardData
    interactionTest.pastedTypes = [...data.types]
    interactionTest.pastedMarker = data.getData('application/x-dopi-canvas-nodes')
  }, { capture: true, once: true }))
  await page.keyboard.press('Control+v')
  await count(3)
  assert.deepEqual(await page.evaluate(() => interactionTest.pastedTypes), ['application/x-dopi-canvas-nodes'])
  assert.match(await page.evaluate(() => interactionTest.pastedMarker), /^[a-f0-9-]{36}$/)
  const first = await graph()
  const [copy] = first.selected
  assert.equal(copy.categoryId, 'shots')
  assert.notEqual(copy.id, 'node-1')
  assert.equal(copy.result.url, original.nodes[1].result.url)
  assert.equal(copy.derivedFrom, undefined)
  assert.ok(!copy.history?.length && !copy.references?.length)
  assert.deepEqual(first.edges, original.edges, 'A single paste cannot retain external inputs')
  await node(copy.id).waitFor()
  await page.keyboard.press('Control+v')
  await count(4)
  const [again] = (await graph()).selected
  assert.equal(again.categoryId, 'shots')
  assert.notEqual(again.id, copy.id)
  assert.notDeepEqual(again.position, copy.position)
  assert.equal(again.title, copy.title, 'Consecutive pastes should use the original clipboard snapshot')
  await undo(3)
  assert.deepEqual((await graph()).nodes, first.nodes)
  await category('prop')
  await page.keyboard.press('Control+v')
  await count(4)
  const [prop] = (await graph()).selected
  assert.equal(prop.categoryId, 'prop')
  assert.equal(prop.result.url, copy.result.url)
  await page.evaluate(id => interactionTest.canvas.getState().updateNodePrompt(id, '副本的新提示词'), prop.id)
  assert.deepEqual((await graph()).nodes.slice(0, 3), first.nodes)
  await node(prop.id).click({ position: { x: 40, y: 40 } })
  await page.keyboard.press('Delete')
  await count(3)
  assert.deepEqual((await graph()).nodes, first.nodes)
  console.log('PASS Ctrl+C across categories, repeated paste, undo, edit and remove only the copy')

  await category('cast')
  await node('node-1').click({ position: { x: 40, y: 40 } })
  await page.keyboard.press('Control+d')
  await count(4)
  const duplicate = await graph()
  assert.equal(duplicate.selected[0].categoryId, 'cast')
  assert.ok(duplicate.edges.some(e => e.source === 'node-0' && e.target === duplicate.selected[0].id))
  await undo(3)
  await context('node-0', '创建副本')
  await count(4)
  const created = await graph()
  assert.ok(created.edges.some(e => e.source === created.selected[0].id && e.target === 'node-1'))
  await undo(3)
  console.log('PASS Ctrl+D and Create duplicate keep incoming and outgoing connections')

  await node('node-1').click({ position: { x: 40, y: 40 } })
  await context('node-0', '复制节点')
  assert.equal((await graph()).nodes.length, 3)
  await category('scene')
  await page.mouse.click(550, 320, { button: 'right' })
  await page.locator('.generation-canvas-v2__context-node-menu').getByRole('menuitem', { name: '粘贴节点', exact: true }).click()
  await count(4)
  const pasted = await graph()
  const [scene] = pasted.selected
  assert.equal(scene.categoryId, 'scene')
  assert.equal(scene.result.url, original.nodes[0].result.url)
  assert.deepEqual(pasted.edges, original.edges)
  await node(scene.id).waitFor()
  await undo(3)
  console.log('PASS right-click copy takes the clicked node, then blank-canvas paste targets the active category')

  await category('cast')
  await node('node-0').click({ position: { x: 40, y: 40 } })
  await page.keyboard.press('Control+a')
  await context('node-0', '复制选中节点')
  await category('scene')
  await page.keyboard.press('Control+v')
  await count(5)
  const batch = await graph()
  assert.equal(batch.selected.length, 2)
  assert.ok(batch.selected.every(n => n.categoryId === 'scene'))
  const [a, b] = batch.selected
  assert.equal(b.position.x - a.position.x, original.nodes[1].position.x - original.nodes[0].position.x)
  assert.deepEqual(batch.edges, original.edges, 'No internal or external wires survive an independent paste')
  assert.ok(batch.selected.every(n => !n.derivedFrom && !n.history?.length && !n.references?.length))
  await undo(3)
  assert.deepEqual((await graph()).edges, original.edges)
  console.log('PASS multi-copy retains relative layout only, no connections, and undoes in one step')

  const manager = page.locator('.canvas-category-manager')
  const manage = page.locator('.canvas-category-action[aria-expanded]')
  const directoryMenu = page.locator('[data-category-context-menu]')
  await manage.click()
  await manager.locator('[data-category-id="cast"]').click()
  await manager.locator('[data-node-id="node-1"]').click({ button: 'right' })
  await directoryMenu.getByRole('menuitem', { name: '创建副本', exact: true }).waitFor()
  await directoryMenu.getByRole('menuitem', { name: '复制节点', exact: true }).click()
  assert.equal((await graph()).nodes.length, 3)
  await manager.locator('[data-category-id="prop"]').click({ button: 'right' })
  await directoryMenu.getByRole('menuitem', { name: '粘贴节点', exact: true }).click()
  await count(4)
  const [fromDirectory] = (await graph()).selected
  assert.equal(fromDirectory.categoryId, 'prop')
  assert.equal(fromDirectory.result.url, original.nodes[1].result.url)
  if (await manager.isVisible()) await manage.click()
  await node(fromDirectory.id).click({ position: { x: 40, y: 40 } })
  await undo(3)
  console.log('PASS category directory copy and paste respect the right-clicked source and destination')

  await page.evaluate(async () => {
    window.oxlycDesktop.assets.importFile = async ({ fileName }) => ({
      id: 'external', name: fileName, data: { url: '/image/external.png', contentType: 'image/png' },
    })
    const data = new DataTransfer()
    const png = await new Promise(resolve => document.createElement('canvas').toBlob(resolve))
    data.items.add(new File([png], 'external.png', { type: 'image/png' }))
    document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })
  await page.waitForFunction(() => interactionTest.canvas.getState().nodes.some(n => n.result?.url === '/image/external.png'))
  assert.equal((await graph()).nodes.length, 4)
  await page.evaluate(() => {
    const input = document.body.appendChild(document.createElement('textarea'))
    input.id = 'draft-copy'
    input.value = '只复制这段提示词'
    input.focus()
    input.select()
  })
  await page.keyboard.press('Control+c')
  await page.keyboard.press('End')
  await page.keyboard.press('Control+v')
  assert.equal(await page.locator('#draft-copy').inputValue(), '只复制这段提示词只复制这段提示词')
  assert.equal((await graph()).nodes.length, 4)
  await page.locator('#draft-copy').evaluate(element => element.remove())
  await page.keyboard.press('Control+v')
  assert.equal((await graph()).nodes.length, 4, 'Copying external text must not paste stale nodes')
  await page.evaluate(() => interactionTest.canvas.getState().deleteNode('node-1'))
  assert.equal((await graph()).nodes.find(n => n.id === copy.id).result.url, original.nodes[1].result.url)
  assert.equal(await page.evaluate(() => interactionTest.audit.generationRequests), 0)
  console.log('PASS external image paste, native text editing and deleting the original leaves the copy intact')
})
