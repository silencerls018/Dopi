// node tests/ux/canvas-pet-locate.e2e.mjs
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-pet-locate', async (page, { base, output }) => {
  page.setDefaultTimeout(9000)
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc.canvas-pet.v1', 'true')
    localStorage.setItem('oxlyc:canvas:composer-pinned', 'false')
    localStorage.setItem('oxlyc.canvas-pet.scale.v1', '2')
  })
  await page.route(/\/(?:image|thumbnail)\/\d\.png$/, route => route.fulfill({
    path: path.resolve('resources/onboarding-demo/shot-2.jpg'), contentType: 'image/jpeg',
  }))
  const pet = page.locator('[data-canvas-pet]')
  const node = page.locator('.generation-canvas-v2-node[data-node-id="shot-0"]')
  const stage = page.locator('.generation-canvas-v2__stage')
  const chat = page.locator('[data-pet-chat]')
  const draft = page.locator('.canvas-assistant textarea')
  const locate = page.getByRole('button', { name: '定位节点 · 巷口相遇' })
  const remove = page.getByRole('button', { name: '移除引用' })
  const center = async el => {
    const r = await el.boundingBox()
    return [r.x + r.width / 2, r.y + r.height / 2]
  }
  const graph = () => page.evaluate(() => {
    const { nodes, edges, groups, canUndo, canRedo } = window.petTest.snapshot()
    return { nodes: nodes.map(n => [n.id, n.position, n.size, n.result]), edges, groups, canUndo, canRedo }
  })
  for (const compact of [false, true]) {
    await page.emulateMedia({ reducedMotion: compact ? 'reduce' : 'no-preference' })
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(base + (compact ? '?handoff&theme=light' : '?handoff'))
    await page.locator('[data-viewport-ready=true]').waitFor()
    await node.locator('img[src$="/thumbnail/0.png"]').first().evaluate(el => el.decode())
    await pet.waitFor()
    const before = await graph()
    await page.mouse.move(...await center(node))
    await page.mouse.down()
    await page.mouse.move(...await center(pet), { steps: 12 })
    await page.locator('[data-offered]').waitFor()
    await page.mouse.up()
    await locate.waitFor()
    await draft.fill('保留这句草稿')
    if (compact) await page.setViewportSize({ width: 350, height: 510 })
    const [x, y] = await center(stage)
    // Put the chat either beside the result or deliberately over its destination.
    const dialog = await chat.boundingBox()
    const [tx, ty] = await center(chat.locator('.pet-dialog__name'))
    await page.mouse.move(tx, ty)
    await page.mouse.down()
    await page.mouse.move(tx - dialog.x + (compact ? x - dialog.width / 2 : 30),
      ty - dialog.y + (compact ? y - dialog.height / 2 : 75), { steps: 10 })
    await page.mouse.up()
    await chat.screenshot({ path: path.join(output, compact ? 'compact.png' : 'dark.png') })
    if (compact) await locate.press('Enter')
    else await locate.locator('.pet-dialog__preview').click()
    await page.waitForFunction(() => window.petTest.snapshot().selectedNodeIds.join() === 'shot-0')
    await page.waitForFunction(([x, y]) => {
      const rect = document.querySelector('.generation-canvas-v2-node[data-node-id="shot-0"]')?.getBoundingClientRect()
      return rect && Math.abs(rect.x + rect.width / 2 - x) < 3 && Math.abs(rect.y + rect.height / 2 - y) < 3
    }, [x, y])
    if (compact) {
      await chat.waitFor({ state: 'hidden' })
      // On very small screens the centred card can occupy the entire
      // garden. The regular launcher must still recover the same draft.
      const launcher = page.locator('.generation-canvas-v2-assistant__launcher')
      await pet.or(launcher).filter({ visible: true }).first().waitFor()
      if (await launcher.isVisible()) await launcher.click()
      else await pet.dblclick()
    }
    await locate.waitFor()
    assert.equal(await draft.inputValue(), '保留这句草稿')
    assert.deepEqual(await graph(), before)
    await remove.click()
    await locate.waitFor({ state: 'detached' })
    assert.deepEqual(await page.evaluate(() => [window.petTest.requests.length, window.petTest.generated, window.petTest.cancelled]), [0, 0, 0])
  }
  console.log('PASS thumbnail and keyboard locate the live node, clear the view when necessary and preserve the draft and graph')
})
