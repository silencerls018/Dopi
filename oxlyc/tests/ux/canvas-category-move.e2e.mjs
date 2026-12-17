/* global interactionTest, getComputedStyle */
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

function seedDemo() {
  const nodes = [
    ['robot', '小白', 100, 160, 265, 265], ['shot-5', '镜头 03 · 苏醒', 730, 40, 250, 250],
    ['shot-7', '镜头 07 · 天台', 730, 355, 250, 250], ['kid', '阿远', 770, 280, 265, 265],
  ].map(([id, title, x, y, width, height], i) => ({
    id, title, kind: 'image', categoryId: id === 'kid' ? 'cast' : 'shots', status: 'success',
    position: { x, y }, size: { width, height }, shotIndex: [1, 3, 7, undefined][i],
    prompt: i === 1 ? '@小白 机器人从睡梦中醒来' : '',
    meta: { userResized: true, imageWidth: 720, imageHeight: 720, imageAspectRatio: 1, previewHeight: height },
    result: { id: 'img-' + id, type: 'image', url: '/resources/onboarding-demo/' + id + '.jpg', createdAt: i + 1 },
  }))
  const edges = ['shot-5', 'shot-7'].map(target => ({ id: 'link-' + target, source: 'robot', target, order: 0 }))
  interactionTest.canvas.getState().restoreSnapshot({ nodes, edges, groups: [], selectedNodeIds: [] })
}

await withProductionFixture('tests/ux/canvas-node-interactions.fixture.tsx', 'canvas-category-move', async (page, { base, output }) => {
  await page.setViewportSize({ width: 1280, height: 820 })
  await page.addInitScript(() => localStorage.setItem('oxlyc:canvas:composer-pinned', 'false'))
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin !== base) return route.abort()
    if (url.pathname.startsWith('/resources/onboarding-demo/')) {
      return route.fulfill({ path: path.join('resources/onboarding-demo', path.basename(url.pathname)) })
    }
    return route.continue()
  })
  await page.goto(base)
  await page.locator('[data-node-id="node-0"]').first().waitFor()
  await page.evaluate(seedDemo)

  const source = page.locator('[data-node-id="robot"]').first()
  const feedback = page.getByTestId('category-move-feedback')
  const view = feedback.getByRole('button', { name: '查看', exact: true })
  const undo = feedback.getByRole('button', { name: '撤销', exact: true })
  const menu = page.locator('[data-node-visual-tag-menu]')
  const option = category => menu.locator(`[data-move-category="${category}"]`)
  const references = page.locator('[data-category-reference]')
  const selectShot = async id => {
    await page.locator(`.generation-canvas-v2-node[data-node-id="${id}"]`).click()
    await page.locator(`[data-category-reference="${id}"]`).waitFor()
    assert.equal(await references.count(), 1)
  }
  const links = page.locator('.generation-canvas-v2__edge[data-source-id="robot"]')
  const category = () => page.evaluate(() => interactionTest.workbench.getState().activeCategoryId)
  const graph = () => page.evaluate(() => {
    const { nodes, edges } = interactionTest.canvas.getState()
    return { edges, cards: nodes.map(({ id, categoryId, title, result, position, prompt, shotIndex, meta }) =>
      ({ id, categoryId, title, result, position, prompt, shotIndex, tag: meta?.visualTag })) }
  })
  const screenshot = name => page.screenshot({ path: path.join(output, name + '.png') })
  const move = async (target, menuShot) => {
    await source.click({ button: 'right' })
    await option(target).hover()
    if (menuShot) {
      await option(target).evaluate(el => Promise.all(el.getAnimations({ subtree: true }).map(a => a.finished)))
      await screenshot(menuShot)
    }
    await option(target).click()
    if (menuShot === 'menu') await page.locator('.category-arrival-flight').waitFor({ state: 'attached' })
    await feedback.waitFor()
    await feedback.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)))
  }
  const focused = async destination => {
    await source.waitFor()
    await page.waitForFunction(id => interactionTest.workbench.getState().activeCategoryId === id &&
      interactionTest.canvas.getState().selectedNodeIds.includes('robot'), destination)
  }
  await links.nth(1).waitFor({ state: 'attached' })
  const original = await graph()
  await move('cast', 'menu')
  assert.equal(await category(), 'shots')
  assert.equal(await source.count(), 0)
  assert.equal(await links.count(), 0)
  const moved = await graph()
  assert.deepEqual(moved.edges, original.edges)
  assert.deepEqual(moved.cards, original.cards.map(card => card.id === 'robot'
    ? { ...card, categoryId: 'cast', tag: 'character', shotIndex: undefined } : card))
  assert.match(await feedback.textContent(), /小白.*角色/)
  assert.equal(await page.locator('[data-category-id="cast"] .category-arrival-pulse').textContent(), '+1')
  assert.equal(await references.count(), 0)
  await screenshot('moved')
  await selectShot('shot-7')
  await selectShot('shot-5')
  assert.match(await references.first().getAttribute('aria-label'), /角色.*小白/)
  await page.mouse.click(340, 370)
  await references.first().waitFor({ state: 'detached' })
  await selectShot('shot-5')

  await page.getByRole('button', { name: '隐藏连线' }).click()
  await references.first().waitFor({ state: 'detached' })
  await page.getByRole('button', { name: '显示连线' }).click()
  await references.first().waitFor()
  await view.click()
  await focused('cast')
  await move('scene', 'return-menu')
  assert.equal(await category(), 'cast')
  assert.equal((await graph()).cards.find(c => c.id === 'robot').tag, 'scene')
  await undo.click()
  await source.waitFor()
  assert.deepEqual(await graph(), moved)
  await move('shots')
  assert.equal(await category(), 'cast')
  await view.click()
  await focused('shots')
  assert.deepEqual(await graph(), original)
  assert.equal(await references.count(), 0)
  await links.nth(1).waitFor({ state: 'attached' })
  await screenshot('restored')

  // Start at the original viewport to check multi-selection and keyboard undo.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.reload()
  await page.locator('[data-node-id="node-0"]').first().waitFor()
  await page.evaluate(seedDemo)
  await source.waitFor()
  await page.keyboard.press('Control+a')
  await move('prop')
  assert.equal(await page.locator('.category-arrival-flight').count(), 0)
  assert.equal(await page.locator('[data-category-id="prop"] .category-arrival-pulse').textContent(), '+3')
  assert.deepEqual((await graph()).cards.map(n => n.categoryId), ['prop', 'prop', 'prop', 'cast'])
  await page.keyboard.press('Control+z')
  await source.waitFor()
  assert.deepEqual(await graph(), original)
  await feedback.waitFor({ state: 'detached' })

  // A later edit must never be undone by an old toast.
  await page.evaluate(() => interactionTest.canvas.getState().clearSelection())
  await move('cast')
  assert.equal(await undo.count(), 1)
  await page.evaluate(() => interactionTest.canvas.getState().updateNodePrompt('shot-5', '引用 @小白'))
  await undo.waitFor({ state: 'detached' })
  await selectShot('shot-5')
  await references.first().click()
  await focused('cast')
  assert.equal((await graph()).cards.find(n => n.id === 'shot-5').prompt, '引用 @小白')

  // A single badge can lead to either of two sources, even across custom categories.
  const custom = await page.evaluate(() => {
    const { nodes, edges, restoreSnapshot } = interactionTest.canvas.getState()
    const other = { id: 'other-reference', source: 'kid', target: 'shot-5', order: 1 }
    restoreSnapshot({ nodes, edges: [...edges, other], groups: [], selectedNodeIds: [] })
    return interactionTest.workbench.getState().addCategory('主角造型').id
  })
  await move(custom)
  assert.match(await feedback.textContent(), /主角造型/)
  await page.locator('.canvas-category-item[data-category-id="shots"]').click()
  await selectShot('shot-5')
  await page.locator('[data-category-reference="shot-5"]').click()
  const choices = page.locator('[data-category-reference-source]')
  await choices.nth(1).waitFor()
  assert.deepEqual(await choices.evaluateAll(items => items.map(e => e.dataset.categoryReferenceSource)), ['robot', 'kid'])
  await screenshot('reference-picker')
  await page.locator('[data-category-reference-source="robot"]').click()
  await focused(custom)
  await move('shots')
  const restored = (await graph()).cards.find(c => c.id === 'robot')
  assert.deepEqual(restored, original.cards.find(c => c.id === 'robot'))

  // Existing mirror nodes can hold independent edits. Neither overwrite nor hide them.
  await view.click()
  await focused('shots')
  await page.evaluate(() => {
    const { nodes, edges, restoreSnapshot } = interactionTest.canvas.getState()
    const robot = nodes.find(n => n.id === 'robot')
    const copy = { ...robot, id: 'legacy', categoryId: 'cast', title: '旧版小白', prompt: '独立编辑',
      shotIndex: undefined, meta: { ...robot.meta, classificationMirrorOf: 'robot' } }
    restoreSnapshot({ nodes: [...nodes, copy], edges, groups: [], selectedNodeIds: [] })
  })
  await move('cast')
  assert.match(await feedback.textContent(), /旧版副本/)
  const after = await graph()
  assert.equal(after.cards.length, 5)
  assert.equal(after.cards.find(c => c.id === 'legacy').prompt, '独立编辑')

  // An imported filename can be a long generation prompt with a truncated UUID.
  // Show a short, display-only name. Manual titles still win and must stay on one line.
  const rawName = 'u1234567890_Real_studio_photographs_of_a_breathtakingly_beaut_6ebd3a1b-40e6-460e-adb4-716c'
  await feedback.getByRole('button', { name: '关闭' }).click()
  await page.evaluate(title => {
    const store = interactionTest.canvas.getState()
    store.updateNode('kid', { title })
  }, rawName)
  await selectShot('shot-5')
  await page.locator('[data-category-reference="shot-5"]').click()
  const imported = page.locator('[data-category-reference-source="kid"]')
  await imported.waitFor()
  assert.equal(await imported.locator('.category-reference-name').innerText(), '参考图 02')
  assert.equal(await imported.getAttribute('title'), '角色 · ' + rawName)
  assert(!(await choices.allInnerTexts()).join('').includes(rawName))
  assert.equal((await graph()).cards.find(n => n.id === 'kid').title, rawName)
  await imported.hover()
  await screenshot('reference-long-file')
  const manualName = '主角第二套造型 · 雨夜在屋顶上撑着蓝色雨伞等待朋友的远景版本'
  await page.evaluate(title => interactionTest.canvas.getState().updateNode('kid', { title }, { canvasTitleEdit: true }), manualName)
  await imported.getByText(manualName).waitFor()
  assert.equal(await imported.getAttribute('title'), '角色 · ' + manualName)
  const sizes = await choices.evaluateAll(items => items.map(item => {
    const name = item.querySelector('.category-reference-name')
    return { height: item.clientHeight, line: name.clientHeight, truncated: name.scrollWidth > name.clientWidth,
      ellipsis: getComputedStyle(name).textOverflow, overflow: item.scrollWidth > item.clientWidth }
  }))
  assert.equal(sizes[0].height, sizes[1].height)
  assert(sizes.every(s => s.height <= 46 && s.line <= 20 && !s.overflow))
  assert(sizes[1].truncated && sizes[1].ellipsis === 'ellipsis')
  await screenshot('reference-long-title')
  await imported.click()
  await page.waitForFunction(() => interactionTest.canvas.getState().selectedNodeIds.includes('kid'))
  assert.equal(await page.evaluate(() => interactionTest.audit.generationRequests), 0)
  console.log('PASS: category moves, custom categories, reference picker, edge visibility, undo, multi-selection, reduced motion, stale notices and legacy copies.')
}, { vite: true })
