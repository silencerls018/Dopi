import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'

const output = '.artifacts/selection-tidy'
await fs.mkdir(output, { recursive: true })
const browser = await chromium.launch({ headless: true, channel: process.platform === 'win32' ? 'msedge' : undefined })
const reports = []
const errors = []
const desktopOnlyErrors = []
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
  page.on('pageerror', error => {
    // This fixture intentionally runs without Electron's model catalog IPC.
    if (error.message === 'model catalog requires the Electron desktop runtime') desktopOnlyErrors.push(error.message)
    else errors.push(error.message)
  })
  const url = `${process.env.OXLYC_TEST_RENDERER_URL || 'http://127.0.0.1:5347'}/tests/ux/selection-tidy.fixture.html`
  for (const count of [2, 3, 5, 9, 30, 50]) {
    await page.goto(url)
    await page.locator('[data-selection-tidy]').waitFor()
    await page.evaluate(count => window.selectionTidyTest.load(count), count)
    const before = await page.evaluate(() => window.selectionTidyTest.store.getState().readSnapshot())
    assert.equal(await page.locator('[data-selection-tidy]').evaluate(button => Boolean(button.compareDocumentPosition(document.querySelector('[data-contact-sheet]')) & Node.DOCUMENT_POSITION_FOLLOWING)), true)
    await page.locator('[data-selection-tidy]').click()
    const menu = page.locator('[data-selection-tidy-menu]')
    const box = await menu.boundingBox()
    assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= 1440 && box.y + box.height <= 1000)
    assert.equal(await menu.evaluate(element => element.parentElement === document.body), true)
    if (count === 3) await page.screenshot({ path: `${output}/toolbar-menu.png` })
    // Keyboard navigation/activation uses the same action as a pointer click.
    await page.keyboard.press('Home')
    await page.keyboard.press('Enter')
    await page.locator('[data-selection-tidy-preview]').waitFor()
    const result = await page.evaluate(() => {
      const state = window.selectionTidyTest.store.getState()
      const result = window.selectionTidyTest.feedback.getState().result
      return { snapshot: state.readSnapshot(), count: result.count, bounds: result.layout.bounds, columns: result.layout.columns }
    })
    assert.equal(result.columns, Math.ceil(Math.sqrt(count)))
    assert.equal(result.bounds.width, result.bounds.height)
    assert.deepEqual(result.snapshot.selectedNodeIds, before.selectedNodeIds)
    assert.deepEqual(result.snapshot.nodes.find(node => node.id === 'unselected'), before.nodes.find(node => node.id === 'unselected'))
    const positions = result.snapshot.nodes.filter(node => node.id !== 'unselected').sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x)
    assert.equal(positions[0].id, `tidy-${count - 1}`)
    assert.equal(result.snapshot.nodes.length, before.nodes.length) // No image or blank placeholder nodes.
    await page.waitForTimeout(650)
    if (count === 3 || count === 50) await page.screenshot({ path: `${output}/arranged-${count}.png` })
    // Undo removes the transient preview and restores all node positions in one step.
    await page.keyboard.press('Control+z')
    await page.waitForFunction(nodes => JSON.stringify(window.selectionTidyTest.store.getState().nodes) === JSON.stringify(nodes), before.nodes)
    await page.locator('[data-selection-tidy-preview]').waitFor({ state: 'detached' })
    reports.push({ count, grid: `${result.columns}x${result.columns}`, untouched: true, undo: true })
  }

  await page.goto(url)
  await page.locator('[data-selection-tidy]').waitFor()
  await page.evaluate(() => window.selectionTidyTest.load(8, true))
  const selection = await page.evaluate(() => window.selectionTidyTest.store.getState().selectedNodeIds)
  await page.locator('[data-node-id="tidy-0"]').click({ button: 'right', position: { x: 40, y: 40 } })
  await page.locator('[data-selection-tidy-context]').waitFor()
  assert.deepEqual(await page.evaluate(() => window.selectionTidyTest.store.getState().selectedNodeIds), selection)
  await page.screenshot({ path: `${output}/context-menu.png` })
  await page.locator('[data-selection-tidy-context] [data-selection-tidy-mode="type"]').click()
  const contextPositions = await page.evaluate(() => window.selectionTidyTest.store.getState().nodes.map(node => ({ id: node.id, position: node.position })))
  const orderedIds = [...contextPositions].filter(node => node.id !== 'unselected').sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x).map(node => node.id)
  assert.deepEqual(orderedIds, ['tidy-5', 'tidy-1', 'tidy-4', 'tidy-0', 'tidy-6', 'tidy-2', 'tidy-7', 'tidy-3'])
  // Let the arrange/viewport transition settle before the next independent gesture.
  await page.waitForTimeout(650)
  await page.evaluate(() => window.selectionTidyTest.store.getState().undo())
  await page.locator('[data-selection-tidy]').click()
  await page.locator('[data-selection-tidy-menu] [data-selection-tidy-mode="type"]').click()
  assert.deepEqual(await page.evaluate(() => window.selectionTidyTest.store.getState().nodes.map(node => ({ id: node.id, position: node.position }))), contextPositions)
  // Empty space inside the selection also offers the same right-click entry.
  await page.waitForTimeout(650)
  const selectionBounds = page.locator('.generation-canvas-v2__selection-bounds')
  const selectionBox = await selectionBounds.boundingBox()
  // Stay inside the rounded corner; the extreme corner belongs to the canvas behind it.
  await selectionBounds.click({ button: 'right', position: { x: selectionBox.width - 24, y: selectionBox.height - 24 } })
  await page.locator('[data-selection-tidy-context]').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('[data-node-visual-tag-menu]').waitFor({ state: 'detached' })
  assert.deepEqual(errors, [])
  await fs.writeFile(`${output}/report.json`, JSON.stringify({ reports, contextAndToolbarMatch: true, contextPreservesSelection: true, selectionBoundsMenu: true, errors, desktopOnlyErrors }, null, 2))
  console.log(JSON.stringify({ reports, contextAndToolbarMatch: true, selectionBoundsMenu: true, errors }))
} finally {
  await browser.close()
}
