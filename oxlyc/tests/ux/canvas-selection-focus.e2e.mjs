/* global window, getComputedStyle */
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/settings-performance.fixture.tsx', 'selection-focus-settings', async (page, { base, output }) => {
  const group = page.locator('[data-selection-focus-settings]')
  const option = mode => group.locator(`input[data-selection-focus-mode="${mode}"]`)
  const open = async (theme, width) => {
    await page.setViewportSize({ width, height: 950 })
    await page.goto(base + '?theme=' + theme)
    await page.locator('[data-settings-tab="general"]').click()
    await group.scrollIntoViewIfNeeded()
    await page.mouse.move(0, 0)
    await page.evaluate(() => window.document.fonts.ready)
    assert.ok(await group.evaluate(el => el.scrollWidth <= el.clientWidth))
    await group.screenshot({ path: path.join(output, 'settings-' + theme + '.png'), animations: 'disabled' })
  }
  await open('dark', 1380)
  assert.equal(await group.getByRole('radio').count(), 7)
  assert.equal(await option('dots').isChecked(), true)
  for (const mode of ['mono', 'dots', 'depth', 'wire', 'link', 'current', 'blur']) {
    await option(mode).check()
    assert.equal(await page.evaluate(() => localStorage.getItem('oxlyc.selection-focus.v1')), mode)
  }
  await open('light', 660)
  assert.equal(await option('blur').isChecked(), true)
  await option('blur').press('ArrowRight')
  assert.equal(await option('link').isChecked(), true)
  await group.getByRole('button').click()
  assert.equal(await option('dots').isChecked(), true)
})

await withProductionFixture('tests/ux/canvas-node-interactions.fixture.tsx', 'canvas-selection-focus', async (first, { base, output }) => {
  const context = await first.context().browser().newContext({ viewport: { width: 1440, height: 950 } })
  const storage = await context.newPage()
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/image/*.png', route => {
    const id = Number(path.basename(route.request().url(), '.png'))
    return route.fulfill({ path: path.resolve('resources/onboarding-demo', `shot-${id + 1}.jpg`), contentType: 'image/jpeg' })
  })
  const node = i => page.locator(`.generation-canvas-v2-node[data-node-id="n${i}"]`)
  const body = i => node(i).locator(':scope > [data-focus-body]')
  const read = i => body(i).evaluate(el => {
    const style = getComputedStyle(el)
    return [style.maskImage, style.filter, Number(style.opacity)]
  })
  const normal = ['none', 'none', 1]
  await storage.route('**/preferences', route => route.fulfill({ contentType: 'text/html', body: '<title>Preferences</title>' }))
  await storage.goto(base + '/preferences')
  const choose = async mode => {
    await storage.evaluate(mode => localStorage.setItem('oxlyc.selection-focus.v1', mode), mode)
    await page.locator(`[data-selection-focus="${mode}"]`).waitFor()
  }
  const setup = async overview => {
    await page.goto(overview ? base + '?zoom=0.45' : base)
    await page.locator('[data-node-id="node-0"]').waitFor()
    await page.evaluate(overview => {
      const { canvas, setCanvasPerformanceMode } = window.interactionTest
      setCanvasPerformanceMode(overview)
      const nodes = Array.from({ length: overview ? 84 : 4 }, (_, i) => ({
        id: 'n' + i, kind: 'image', categoryId: 'shots', title: ['发现', '相遇', '回家', '修理'][i] || '背景',
        position: { x: i * 350 - 10, y: 95 },
        size: { width: 260, height: 260 }, prompt: '', status: 'success',
        meta: { imageAspectRatio: 1, previewHeight: 260, userResized: true },
        result: { id: 'r' + i, type: 'image', url: '/image/' + (i % 4) + '.png', createdAt: 1 },
        ...(i === 2 ? { stickers: [{ id: 'heart', kind: 'heart', x: .82, y: .18, rotation: -8 }] } : {}),
      }))
      const edges = [[0, 1], [1, 2]].map(([a, b]) => ({ id: 'e' + a, source: 'n' + a, target: 'n' + b, mode: 'reference' }))
      canvas.getState().restoreSnapshot({ nodes, edges, groups: [], selectedNodeIds: [] })
      canvas.getState().selectNode('n0')
    }, overview)
    await body(2).waitFor()
    if (!overview) await page.waitForFunction(() => {
      const surfaces = window.document.querySelectorAll('[data-focus-body="preview"]')
      return surfaces.length === 4 && [...surfaces].every(el =>
        el.querySelector('img, canvas') && !el.querySelector('.generation-canvas-v2-node__media-loading'))
    })
    await page.mouse.move(5, 5)
    await page.locator('[data-viewport-moving="true"]').waitFor({ state: 'hidden' })
    assert.equal(await node(2).getAttribute('data-render-mode'), overview ? 'lightweight' : null)
  }
  for (const overview of [false, true]) {
    await setup(overview)
    assert.match((await read(2))[0], /radial-gradient/)
    for (const mode of ['dots', 'mono', 'blur', 'depth', 'wire', 'current', 'link']) {
      await choose(mode)
      assert.deepEqual(await read(0), normal)
      assert.deepEqual(await read(1), normal)
      const before = await read(2)
      if (mode === 'mono') assert.match(before[1], /grayscale/)
      if (mode === 'blur') assert.match(before[1], /blur/)
      if (mode === 'depth') {
        assert.equal(before[2], .58)
        assert.equal((await read(3))[2], .23)
      }
      if (mode === 'wire') assert.equal(before[2], 0)
      if (mode === 'current') assert.equal(before[2], .24)
      if (mode === 'link') {
        assert.deepEqual(before, normal)
        assert.equal(await page.locator('[data-static] .generation-canvas-v2__connection-highlight').count(), 2)
      }
      assert.equal(await node(2).locator('[data-sticker-id="heart"]').isVisible(), true)
      if (!overview) await page.screenshot({ path: path.join(output, mode + '.png'), clip: { x: 40, y: 175, width: 1384, height: 310 } })
      await body(2).hover()
      assert.deepEqual(await read(2), normal)
      if (!overview && mode === 'dots') {
        await page.screenshot({ path: path.join(output, 'hover.png'), clip: { x: 40, y: 175, width: 1384, height: 310 } })
      }
      assert.deepEqual(await page.evaluate(() => window.interactionTest.canvas.getState().selectedNodeIds), ['n0'])
      await page.mouse.move(5, 5)
      assert.deepEqual(await read(2), before)
    }
    await choose('dots')
    await page.evaluate(() => window.interactionTest.canvas.getState().selectNodes(['n0', 'n2']))
    await page.locator('[data-node-id="n2"][data-selected="true"]').waitFor()
    assert.deepEqual(await read(2), normal)
    assert.match((await read(3))[0], /radial-gradient/)
    await page.evaluate(() => window.interactionTest.canvas.getState().clearSelection())
    await page.locator('[data-selection-dimmed="true"]').waitFor({ state: 'hidden' })
    assert.deepEqual(await read(3), normal)
    assert.equal(await page.evaluate(() => window.interactionTest.audit.generationRequests), 0)
  }
  // The regular stage is shared by built-ins, audio creation and user categories.
  await page.goto(base)
  await page.locator('[data-node-id="node-0"]').waitFor()
  const categories = await page.evaluate(() => {
    const { canvas, workbench } = window.interactionTest
    const custom = workbench.getState().addCategory('新建分类')
    const ids = ['cast', 'scene', 'prop', 'audio', custom.id]
    const nodes = ids.flatMap((categoryId, i) => canvas.getState().nodes.map((node, j) => ({
      ...node, categoryId, id: 'n' + (2 * i + j),
    })))
    canvas.getState().restoreSnapshot({ nodes, edges: [], groups: [], selectedNodeIds: [] })
    return ids
  })
  for (const [i, id] of categories.entries()) {
    await page.locator(`.canvas-category-strip button[data-category-id="${id}"]`).click()
    if (id === 'audio') await page.getByRole('button', { name: '声音创作画布' }).click()
    await node(i * 2).click({ position: { x: 40, y: 40 } })
    await page.mouse.move(5, 5)
    assert.deepEqual(await read(i * 2), normal, id)
    assert.match((await read(i * 2 + 1))[0], /radial-gradient/, id)
    await choose('mono')
    assert.match((await read(i * 2 + 1))[1], /grayscale/, id)
    await choose('dots')
  }
  assert.deepEqual(errors, [])
  await context.close()
})
