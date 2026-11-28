import assert from 'node:assert/strict'
import path from 'node:path'
import { dragAcrossText } from './drama-breakdown-progress.mjs'

const size = locator => locator.evaluate(element => [element.offsetWidth, element.offsetHeight])

export async function verifyLibraryTopSelection(library) {
  const title = library.getByRole('heading', { name: '全剧资产库', exact: true })
  assert.equal(await dragAcrossText(title, library.locator('.drama-title-copy > span')), '', 'Dragging the library heading and project name must not select text')
  assert.equal(await title.evaluate(el => getComputedStyle(el).userSelect), 'none')
  const search = library.getByRole('searchbox', { name: '搜索资产', exact: true })
  await search.fill('红车票')
  await search.press('End')
  await search.press('Shift+Home')
  assert.equal(await search.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)), '红车票')
  assert.equal(await search.evaluate(el => getComputedStyle(el).userSelect), 'text')
  await search.fill('')
}

export async function verifyLibraryWindow(page, library, reopen, evidenceDirectory) {
  const board = library.locator('.drama-board')
  const cards = board.locator('.drama-card[id]')
  const initial = await size(library)
  const viewport = await page.evaluate(() => [innerWidth, innerHeight])
  assert.ok(initial[0] < viewport[0] && initial[1] < viewport[1], 'First open leaves the workbench visible')
  const segments = library.getByRole('group', { name: '资产分类' })
  const checkCategorySizes = async () => {
    const buttons = await segments.getByRole('button').evaluateAll(elements => elements.map(button => ({
      height: button.offsetHeight, fits: button.scrollWidth <= button.clientWidth + 1,
    })))
    assert.equal(buttons.length, 4)
    assert.ok(buttons.every(button => button.height >= 44 && button.fits), 'Category filters stay easy to read and click')
  }
  await checkCategorySizes()
  for (const key of ['character', 'scene', 'prop']) {
    const heading = board.locator(`.drama-category-heading[data-category="${key}"]`)
    const count = await board.locator(`.drama-card[id][data-category="${key}"]`).count()
    assert.ok(count > 0)
    assert.equal(Number(await heading.locator('.drama-category-count').textContent()), count)
  }
  const message = library.getByRole('button', { name: '关闭提示', exact: true })
  if (await message.isVisible()) await message.click()
  const screenshotPath = path.join(evidenceDirectory, 'library-overview.png')
  await page.screenshot({ path: screenshotPath })
  await segments.screenshot({ path: path.join(evidenceDirectory, 'category-filters.png') })

  const grip = library.getByRole('button', { name: '调整资产库窗口大小', exact: true })
  const bounds = await grip.boundingBox()
  assert.ok(bounds)
  const x = bounds.x + bounds.width / 2
  const y = bounds.y + bounds.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x - 115, y - 72, { steps: 7 })
  await page.mouse.up()
  const resized = await size(library)
  assert.ok(resized[0] < initial[0] && resized[1] < initial[1], 'Both axes respond to the resize handle')
  await segments.getByRole('button', { name: /^场景\s*\d+/ }).click()
  assert.ok(await cards.count() > 0)
  assert.deepEqual(await cards.evaluateAll(nodes => [...new Set(nodes.map(node => node.dataset.category))]), ['scene'])
  await segments.getByRole('button', { name: /^全部\s*\d+/ }).click()
  await library.getByRole('button', { name: '最大化资产库', exact: true }).click()
  assert.deepEqual(await size(library), viewport)
  await verifyLibraryTopSelection(library)
  await library.getByRole('button', { name: '还原资产库窗口', exact: true }).click()
  assert.deepEqual(await size(library), resized)
  await reopen()
  await board.waitFor()
  assert.deepEqual(await size(library), resized)

  await library.locator('.drama-report-card strong').dblclick()
  await page.frameLocator('iframe[title="原版全剧总表阅读器"]').locator('button[data-view=scene]').waitFor()
  assert.deepEqual(await size(library), viewport)
  await page.keyboard.press('Escape')
  await library.getByRole('button', { name: '最大化资产库', exact: true }).waitFor()
  assert.deepEqual(await size(library), resized)

  const arrange = library.locator('summary', { hasText: '整理布局' })
  await arrange.click()
  await library.getByRole('button', { name: '按名称', exact: true }).click()
  await arrange.click()
  assert.equal(await library.getByRole('button', { name: '按名称', exact: true }).getAttribute('aria-pressed'), 'true')
  await arrange.click()
  await library.getByRole('button', { name: '撤销排列', exact: true }).click()
  await arrange.click()
  assert.equal(await library.getByRole('button', { name: '按剧本顺序', exact: true }).getAttribute('aria-pressed'), 'true')
  await arrange.click()

  const corner = await grip.boundingBox()
  assert.ok(corner)
  const cornerX = corner.x + corner.width / 2
  const cornerY = corner.y + corner.height / 2
  await page.mouse.move(cornerX, cornerY)
  await page.mouse.down()
  await page.mouse.move(cornerX - Math.max(0, resized[0] - 550), cornerY - Math.max(0, resized[1] - 470), { steps: 6 })
  await page.mouse.up()
  const narrow = await size(library)
  assert.ok(narrow[0] <= 551 && narrow[1] <= 471)
  await checkCategorySizes()
  const maximize = await library.getByRole('button', { name: '最大化资产库', exact: true }).boundingBox()
  const close = await library.getByRole('button', { name: '关闭全剧资产库', exact: true }).boundingBox()
  assert.ok(maximize && close && Math.abs(maximize.y - close.y) < 5, 'Window controls stay together in compact view')
  await segments.getByRole('button', { name: /^道具\s*\d+/ }).click()
  const search = library.getByRole('searchbox', { name: '搜索资产' })
  await search.fill('红车票')
  assert.equal(await cards.count(), 1)
  await search.fill('')
  await segments.getByRole('button', { name: /^全部\s*\d+/ }).click()
  const firstTitle = await cards.first().locator('.drama-name').boundingBox()
  const stage = await board.boundingBox()
  assert.ok(stage && firstTitle && firstTitle.y >= stage.y && firstTitle.y + firstTitle.height <= stage.y + stage.height,
    'The first asset name is readable at a compact window size')
  await page.screenshot({ path: path.join(evidenceDirectory, 'library-compact.png') })
  await grip.press('Enter')
  assert.deepEqual(await size(library), initial)
  console.log('Verified window sizing, restore, full-screen report, category counts, filtering and layout undo.', screenshotPath)
}
