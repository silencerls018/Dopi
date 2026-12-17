// node tests/ux/canvas-pet-pranks.e2e.mjs
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-pet-pranks', async (page, { base, output }) => {
  page.setDefaultTimeout(16000)
  await page.clock.install()
  await page.setViewportSize({ width: 1520, height: 960 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc.canvas-pet.v1', 'true')
    localStorage.setItem('oxlyc:canvas:composer-pinned', 'false')
    const roll = Number(location.search.slice(1))
    Math.random = () => roll
  })
  await page.route('**/image/*.png', route => {
    const index = Number(path.parse(route.request().url()).name) % 8
    return route.fulfill({ path: path.resolve('resources/onboarding-demo', 'shot-' + (index + 1) + '.jpg'), contentType: 'image/jpeg' })
  })
  const prank = page.locator('[data-pet-prank]')
  const before = () => page.evaluate(() => window.petTest.snapshot())
  const reset = async (roll, ms, mixed = false, aim = false) => {
    await page.goto(base + '?' + roll)
    await page.locator('[data-canvas-pet]').waitFor()
    await page.evaluate(mixed => {
      const { nodes: [n] } = window.petTest.snapshot()
      const nodes = ['捡到一颗星', '啊，是你呀', '一起回家', '小小修理师', '第一次眨眼', '晚安'].map((title, i) => ({
        ...n, title, id: 'shot-' + i, position: { x: 35 + i % 3 * 407, y: 55 + Math.floor(i / 3) * 365 },
        result: { ...n.result, id: 'image-' + i, url: '/image/' + i + '.png' },
      }))
      const edges = nodes.slice(1).map((n, i) => ({ id: 'e' + i, source: nodes[i].id, target: n.id, mode: 'reference', order: i }))
      const groups = []
      if (mixed) {
        groups.push({ id: 'g', name: '午后', categoryId: 'shots', nodeIds: ['shot-0', 'shot-1'], createdAt: 1, updatedAt: 1 })
        for (const node of nodes.slice(0, 2)) node.groupId = 'g'
        Object.assign(nodes[1], { kind: 'text', prompt: '一盏灯亮了', result: undefined })
        Object.assign(nodes[2], { kind: 'audio', result: { id: 'music', type: 'audio', createdAt: 1 } })
        Object.assign(nodes[3], { status: 'idle', result: undefined })
        Object.assign(nodes[4], { kind: 'video', result: { id: 'clip', type: 'video', thumbnailUrl: '/image/4.png', createdAt: 1 } })
      }
      window.petTest.restoreArt({ nodes, edges, groups, selectedNodeIds: [] })
    }, mixed)
    await page.waitForFunction(() => window.petTest.snapshot().nodes.every(n => n.result?.type !== 'image' ||
      (n.meta.imageWidth && n.meta.imageHeight)))
    if (aim) await page.locator('.generation-canvas-v2-node[data-node-id="shot-0"]').hover()
    else await page.mouse.move(70, 130)
    await page.clock.fastForward(4500)
    await page.locator('[data-pet-pose="idle"]').waitFor()
    await page.waitForTimeout(440)
    const graph = await before()
    await page.clock.fastForward(ms)
    await prank.waitFor()
    assert.equal(await prank.count(), 1)
    assert.equal(await page.locator('[data-pet-toss]').count(), 0)
    assert.equal(await prank.evaluate(el => getComputedStyle(el).pointerEvents), 'none')
    return graph
  }
  for (const [roll, ms, level, action] of [
    [.08, 301000, 'chaos', 'move'], [.92, 601000, 'late', 'click'],
    [.53, 181000, 'chain', 'wheel'], [.2, 601000, 'late', 'key'],
    [.25, 301000, 'chaos', 'move'], [.58, 301000, 'chaos', 'key'],
    [.73, 301000, 'chaos', 'move'],
  ]) {
    const original = await reset(roll, ms)
    assert.equal(await prank.getAttribute('data-level'), level)
    const effects = (await prank.getAttribute('data-damage')).split(' ')
    const story = await prank.getAttribute('data-pet-prank')
    console.log(level, story, effects)
    assert.ok(effects.length >= 2)
    if (level === 'chaos') assert.ok(effects.includes('glass') && effects.includes('hang'))
    if (story === 'domino') assert.ok(effects.includes('fall'))
    if (story === 'cookie') assert.ok(effects.includes('bite'))
    if (story === 'flip') assert.ok(effects.includes('flip'))
    await page.waitForTimeout(2490)
    await page.screenshot({ path: path.join(output, story + '.png') })
    if (story === 'repair') {
      await page.waitForTimeout(1430)
      await page.screenshot({ path: path.join(output, 'taped.png') })
      await page.waitForTimeout(1840)
      await page.screenshot({ path: path.join(output, 'relapse.png') })
    }
    assert.deepEqual(await before(), original)
    if (action === 'move') await page.mouse.move(74, 134)
    if (action === 'click') await page.mouse.down({ button: 'middle' })
    if (action === 'wheel') await page.mouse.wheel(0, 30)
    if (action === 'key') await page.keyboard.press('Escape')
    await prank.waitFor({ state: 'detached' })
    if (action === 'click') await page.mouse.up({ button: 'middle' })
    assert.equal(await page.locator('[data-node-id]').evaluateAll(els => els.some(e => getComputedStyle(e).opacity === '0')), false)
    const now = await before()
    assert.deepEqual(now, { ...original, canvasOffset: now.canvasOffset })
    assert.equal(await page.evaluate(() => window.petTest.generated + window.petTest.requests.length), 0)
  }
  const mixed = await reset(.74, 301000, true)
  const media = (await prank.getAttribute('data-media')).split(' ')
  assert.deepEqual(new Set(media), new Set(['text', 'image', 'video', 'audio']))
  assert.equal(mixed.groups.length, 1)
  const group = page.locator('.generation-canvas-v2__group-box[data-group-id="g"]')
  assert.equal(await group.evaluate(el => getComputedStyle(el).opacity), '0')
  await page.waitForTimeout(2550)
  await page.screenshot({ path: path.join(output, 'mixed.png') })
  assert.deepEqual(await before(), mixed)
  await page.evaluate(() => window.petTest.start('shot-5'))
  await prank.waitFor({ state: 'detached', timeout: 2000 })
  assert.notEqual(await group.evaluate(el => getComputedStyle(el).opacity), '0')
  assert.equal(await page.locator('[data-node-id="shot-5"][data-status="running"]').count(), 1)
  // No mouse movement between impact and the first press. A painted fragment
  // must never steal the click or move the real hit target.
  await reset(.1, 301000, false, true)
  await page.waitForTimeout(1500)
  await page.mouse.down()
  assert.equal(await prank.count(), 0)
  await page.mouse.up()
  await page.waitForFunction(() => window.petTest.snapshot().selectedNodeIds.includes('shot-0'))
  console.log('PASS staged mischief, intact graph, mixed media, restoration on input and new tasks')
})
