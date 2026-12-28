// node tests/ux/canvas-pet-task-shortcut.e2e.mjs
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-pet-task-shortcut', async (page, { base, output }) => {
  page.setDefaultTimeout(7000)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc.canvas-pet.v1', 'true')
    localStorage.setItem('oxlyc:canvas:composer-pinned', 'false')
    window.revealed = []
    window.addEventListener('oxlyc-focus-generation-reference', e => window.revealed.push(e.detail))
  })
  await page.route('**/image/*.png', route => route.fulfill({
    path: path.resolve('resources/onboarding-demo/shot-2.jpg'), contentType: 'image/jpeg',
  }))
  const menu = page.locator('.pet-actions')
  const row = menu.locator('[data-pet-task]')
  const open = async () => {
    await page.locator('[data-canvas-pet]').click({ button: 'right' })
    await menu.waitFor()
  }
  const snapshot = () => page.evaluate(() => window.petTest.snapshot())
  const ready = async query => {
    await page.goto(base + query)
    await page.locator('[data-viewport-ready="true"]').waitFor()
    await page.waitForFunction(() => window.petTest.snapshot().nodes.every(n => n.meta.imageWidth && n.meta.imageHeight))
  }
  await ready('')
  await open()
  assert.equal(await row.count(), 0, 'Plain imported media has no task')
  await page.keyboard.press('Escape')
  await page.evaluate(() => {
    const state = window.petTest.snapshot()
    state.nodes = state.nodes.map(node => node.id !== 'shot-1' ? node : {
      ...node, position: { x: 3600, y: 500 }, title: '结伴回家 · ' + '长镜头'.repeat(20),
    })
    window.petTest.restoreArt(state)
    window.petTest.start('shot-1')
  })
  await open()
  await menu.locator('[data-pet-task="running"]').waitFor()
  assert.match(await row.textContent(), /结伴回家/)
  assert.equal(await menu.evaluate(el => el.scrollWidth <= el.clientWidth), true)
  await menu.screenshot({ path: path.join(output, 'active.png') })
  const before = await snapshot()
  assert.equal(before.nodes.find(n => n.id === 'shot-1').position.x, 3600)
  await row.click()
  await menu.waitFor({ state: 'detached' })
  await page.waitForFunction(() => {
    const card = document.querySelector('.generation-canvas-v2-node[data-node-id="shot-1"]')?.getBoundingClientRect()
    return card && card.left > 0 && card.right < innerWidth
  })
  const after = await snapshot()
  assert.deepEqual(after.selectedNodeIds, ['shot-1'])
  assert.deepEqual(after.nodes.map(n => n.position), before.nodes.map(n => n.position))
  assert.deepEqual(after.edges, before.edges)
  assert.deepEqual(await page.evaluate(() => window.revealed),
    [{ kind: 'node', id: 'shot-1', projectId: 'pet-test', canvasId: 'garden' }])
  await page.waitForTimeout(500)
  await open()
  await page.evaluate(() => window.petTest.finishNode('shot-1'))
  await menu.locator('[data-pet-task="success"]').waitFor()
  await row.focus()
  await page.keyboard.press('Enter')
  await menu.waitFor({ state: 'detached' })
  assert.equal(await page.evaluate(() => window.revealed.length), 2)
  // The replacement run must not inherit a press that started on the old result.
  await page.waitForTimeout(500)
  await open()
  await row.hover()
  await page.mouse.down()
  await page.evaluate(() => window.petTest.start('shot-1'))
  await menu.locator('[data-pet-task="running"]').waitFor()
  await page.mouse.up()
  assert.equal(await page.evaluate(() => window.revealed.length), 2)

  await page.setViewportSize({ width: 720, height: 510 })
  await ready('?theme=light')
  await page.evaluate(() => {
    const state = window.petTest.snapshot()
    state.nodes = state.nodes.map(node => node.id !== 'shot-1' ? node : {
      ...node,
      status: 'error', error: 'Fixture failure', runs: [{ id: 'job', status: 'error', startedAt: 1, updatedAt: 2 }],
    })
    window.petTest.restoreArt(state)
  })
  await open()
  await menu.locator('[data-pet-task="error"]').waitFor()
  const box = await menu.boundingBox()
  assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= 720 && box.y + box.height <= 510)
  await menu.screenshot({ path: path.join(output, 'compact.png') })
  await row.click()
  assert.deepEqual((await snapshot()).selectedNodeIds, ['shot-1'])
  assert.deepEqual(await page.evaluate(() => {
    const { requests, generated, cancelled } = window.petTest
    return [requests.length, generated, cancelled]
  }), [0, 0, 0])
  console.log('PASS imports ignored, offscreen job, live result, keyboard, rerun during press, compact failure, no auto retry')
})
