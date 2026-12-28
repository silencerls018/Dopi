import assert from 'node:assert/strict'
import path from 'node:path'
import { dragAcrossText } from './drama-breakdown-progress.mjs'

const size = locator => locator.evaluate(element => [element.offsetWidth, element.offsetHeight])
const button = (root, name) => root.getByRole('button', { name, exact: true })
const overview = library => button(library.getByRole('group', { name: '资产视图', exact: true }), '总览')

export async function verifyLibraryCloseLifecycle(app, page, blockLibraryPopup) {
  const entry = page.getByRole('button', { name: '全剧资产库', exact: true })
  await page.evaluate(async () => {
    await window.oxlycDesktop.projects.create({ id: 'library-close-target', name: '关闭窗口验收', payload: {} })
    const open = window.open.bind(window)
    window.open = (...args) => {
      const child = open(...args)
      if (args[1] !== 'oxlyc-drama-library' || !child) return child
      // Preserve the real document and native window, but model Electron releasing
      // the opener's IPC-backed close method before React unmounts the project.
      return {
        get document() { return child.document },
        get closed() { return child.closed },
        close() { throw new Error('IPC method called after context was released') },
      }
    }
  })
  const created = app.waitForEvent('window')
  await entry.click()
  const child = await created
  await child.getByRole('dialog', { name: '全剧资产库' }).waitFor()
  await Promise.all([
    child.waitForEvent('close', { timeout: 15000 }),
    page.evaluate(() => { location.hash = '/studio?projectId=library-close-target' }),
  ])
  await page.locator('.workbench-shell__body[aria-busy="false"]').waitFor()
  await page.evaluate(() => window.oxlycDesktop.dramaAssets.closeLibraryWindow())

  await page.evaluate(blockLibraryPopup)
  await page.getByRole('button', { name: '画布', exact: true }).click()
  await page.locator('.generation-canvas-v2__stage').hover()
  await entry.click()
  const embedded = page.getByRole('dialog', { name: '全剧资产库' })
  await embedded.getByRole('button', { name: '关闭全剧资产库' }).click()
  await embedded.waitFor({ state: 'detached' })
  assert.ok(await entry.isVisible())
}

export async function verifyLibraryReturn(app, page, blockLibraryPopup, pageErrors) {
  const entry = page.getByRole('button', { name: '全剧资产库', exact: true })
  const back = library => library.getByRole('button', { name: '返回画布', exact: true })
  const generation = page.locator('.workbench-shell[data-workspace-mode=generation] .generation-canvas-v2__stage')
  const created = app.waitForEvent('window')
  await entry.click()
  const child = await created
  child.on('pageerror', error => pageErrors.push(error.message))
  const library = child.getByRole('dialog', { name: '全剧资产库' })
  await library.getByRole('button', { name: '分析剧本', exact: true }).click()
  const script = library.getByRole('textbox', { name: '剧本原文' })
  const draft = '场一。雨夜，窗前。'
  await script.fill(draft)
  await page.getByRole('button', { name: '创作', exact: true }).click()
  await page.locator('.workbench-shell[data-workspace-mode=creation]').waitFor()
  const host = await app.browserWindow(page)
  await host.evaluate(win => win.minimize())
  await back(library).click()
  await generation.waitFor()
  await page.waitForFunction(() => document.hasFocus())
  assert.equal(await host.evaluate(win => win.isMinimized()), false)
  assert.equal(child.isClosed(), false)
  await generation.hover()
  await entry.click()
  assert.equal(await script.inputValue(), draft)
  await Promise.all([child.waitForEvent('close'), child.close()])

  await page.evaluate(blockLibraryPopup)
  await generation.hover()
  await entry.click()
  const embedded = page.getByRole('dialog', { name: '全剧资产库' })
  await back(embedded).click()
  await embedded.waitFor({ state: 'detached' })
  await generation.hover()
  assert.equal(await generation.isVisible(), true)
}

export async function verifyLibraryTopSelection(library) {
  await overview(library).click()
  const navigation = library.getByRole('navigation', { name: '资产库视图', exact: true })
  assert.deepEqual(await navigation.getByRole('button').allTextContents(), ['资产档案', '按场制作', '人物关系'])
  const title = library.getByRole('heading', { name: '全剧资产库', exact: true })
  const tools = library.getByRole('group', { name: '资产视图', exact: true })
  const filter = library.getByRole('group', { name: '资产分类' })
  const heading = library.locator('.drama-category-heading').first()
  assert.equal(await dragAcrossText(title, overview(library)), '', 'Dragging through the header must not select text')
  const mouse = library.page().mouse
  for (const row of [tools, filter, heading]) {
    await row.scrollIntoViewIfNeeded()
    const bounds = await row.boundingBox()
    const frame = await library.boundingBox()
    assert.ok(bounds && frame)
    const y = bounds.y + bounds.height / 2
    await mouse.move(frame.x + 4, y)
    await mouse.down()
    await mouse.move(frame.x + frame.width - 8, y, { steps: 16 })
    await mouse.up()
    assert.equal(await row.evaluate(el => el.ownerDocument.getSelection().toString()), '', 'Horizontal drag must not select library text')
  }
  assert.equal(await title.evaluate(el => getComputedStyle(el).userSelect), 'none')
  const search = library.getByRole('searchbox', { name: '搜索资产', exact: true })
  await search.fill('红车票')
  await search.press('End')
  await search.press('Shift+Home')
  assert.equal(await search.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)), '红车票')
  assert.equal(await search.evaluate(el => getComputedStyle(el).userSelect), 'text')
  await search.fill('')
  assert.equal(await library.locator('details.drama-management').evaluate(el => el.open), false)
  assert.equal(await library.locator('.drama-writing-sheet').count(), 0, 'Keep project writing settings unmounted until opened')
}

async function verifyBatchScope(library, scope) {
  await button(library, '批量制作').click()
  const batch = library.getByRole('region', { name: '批量制作', exact: true })
  const list = library.getByRole('region', { name: '资产总览', exact: true })
  const checked = list.getByRole('checkbox', { checked: true })
  const all = button(batch, '全选筛选结果')
  const partial = batch.getByRole('button', { name: /^补缺图/ })
  const project = batch.getByRole('button', { name: /^生成全剧缺失素材/ })
  assert.ok(await partial.isDisabled())
  await all.click()
  await project.waitFor()
  const total = await checked.count()
  await scope.selectOption({ index: 1 })
  await partial.waitFor()
  const kept = await checked.count()
  assert.ok(kept > 0 && kept < total)
  assert.equal(kept, await list.getByRole('checkbox').count())
  await scope.selectOption('')
  assert.equal(await checked.count(), kept, 'Clearing the scene filter must not reselect hidden assets')
  await all.click()
  await project.waitFor()
  await button(batch, '退出批量').click()
}

export async function verifyLibraryToolbar(library, evidenceDirectory) {
  const menu = library.locator('details.drama-management')
  const trigger = menu.locator(':scope > summary')
  const scope = library.getByRole('combobox', { name: '筛选场次' })
  const filters = library.locator('.drama-filters')
  const dismiss = library.getByRole('button', { name: '关闭提示' })
  if (await dismiss.isVisible()) await dismiss.click()
  const page = library.page()
  const frame = await library.boundingBox()
  const bottom = await filters.boundingBox()
  const headerHeight = bottom.y + bottom.height - frame.y
  if (frame.width >= 1160) assert.ok(headerHeight < 192, 'Expected a three-row header, got ' + headerHeight)
  await page.screenshot({ path: path.join(evidenceDirectory, 'library-toolbar.png'),
    clip: { x: frame.x, y: frame.y, width: frame.width, height: headerHeight } })
  await trigger.click()
  await page.keyboard.press('Escape')
  assert.equal(await menu.evaluate(el => el.open), false)
  const settings = library.getByRole('region', { name: '项目写词设置', exact: true })
  const openSettings = async () => {
    await button(menu, '项目写词设置').click()
    await settings.getByRole('radiogroup', { name: '项目生图写词 Skill' }).waitFor()
  }
  await trigger.click()
  await openSettings()
  await page.keyboard.press('Escape')
  await settings.waitFor({ state: 'detached' })
  assert.equal(await menu.evaluate(el => el.open), false)
  await verifyBatchScope(library, scope)
  await library.getByRole('button', { name: '还原资产库窗口', exact: true }).click()
  const grip = await library.getByRole('button', { name: '调整资产库窗口大小' }).boundingBox()
  const initial = await library.boundingBox()
  const x = grip.x + grip.width / 2
  const y = grip.y + grip.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x - Math.max(0, initial.width - 550), y - Math.max(0, initial.height - 470), { steps: 6 })
  await page.mouse.up()
  await library.locator('.drama-category-filters').waitFor()
  await scope.selectOption({ index: 1 })
  await trigger.click()
  const compact = await library.boundingBox()
  const actions = await menu.locator('.drama-management-actions').boundingBox()
  await library.screenshot({ path: path.join(evidenceDirectory, 'toolbar-compact.png') })
  assert.ok(actions.y + actions.height <= compact.y + compact.height, 'The menu must fit inside the resized window')
  await openSettings()
  assert.ok(await library.locator('.drama-window-content').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  await page.keyboard.press('Escape')
  await settings.waitFor({ state: 'detached' })
  console.log('Verified toolbar and scope, height:', headerHeight, 'evidence:', evidenceDirectory)
}

export async function verifyLibraryWindow(page, library, reopen, evidenceDirectory) {
  await overview(library).click()
  const list = library.getByRole('region', { name: '资产总览', exact: true })
  const cards = list.locator('.drama-card[id]')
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
    const heading = list.locator(`.drama-category-heading[data-category="${key}"]`)
    const count = await list.locator(`.drama-card[id][data-category="${key}"]`).count()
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
  await overview(library).click()
  await list.waitFor()
  assert.deepEqual(await size(library), resized)

  await library.locator('.drama-report-card strong').dblclick()
  await page.frameLocator('iframe[title="原版全剧总表阅读器"]').locator('button[data-view=scene]').waitFor()
  assert.deepEqual(await size(library), viewport)
  await page.keyboard.press('Escape')
  await library.getByRole('button', { name: '最大化资产库', exact: true }).waitFor()
  assert.deepEqual(await size(library), resized)

  const sort = library.getByRole('combobox', { name: '资产排序' })
  assert.deepEqual(await sort.locator('option').allTextContents(), ['按剧本顺序', '按名称', '按首次出场'])
  await sort.selectOption('appearance')
  await reopen()
  await overview(library).click()
  await list.waitFor()
  assert.equal(await sort.inputValue(), 'appearance')
  await sort.selectOption('script')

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
  const mainCamera = page.locator('.generation-canvas-v2__canvas')
  const cameraBefore = await mainCamera.evaluate(el => getComputedStyle(el).transform)
  assert.ok(await list.evaluate(el => el.scrollHeight > el.clientHeight && el.scrollWidth <= el.clientWidth + 1),
    'The compact asset list scrolls vertically and fits its available width')
  await list.hover()
  await page.mouse.wheel(0, 320)
  await page.waitForFunction(() => document.querySelector('.drama-asset-list')?.scrollTop > 0)
  assert.equal(await mainCamera.evaluate(el => getComputedStyle(el).transform), cameraBefore)
  const art = cards.last().locator('.drama-art')
  await art.scrollIntoViewIfNeeded()
  const top = await list.evaluate(el => el.scrollTop)
  await art.click()
  await library.getByRole('region', { name: '资产档案', exact: true }).waitFor()
  await overview(library).click()
  assert.ok(Math.abs(await list.evaluate(el => el.scrollTop) - top) <= 1, 'Returning from detail restores the overview position')
  await cards.first().locator('.drama-name').scrollIntoViewIfNeeded()
  await page.screenshot({ path: path.join(evidenceDirectory, 'library-compact.png') })
  await grip.press('Enter')
  assert.deepEqual(await size(library), initial)
  console.log('Verified window sizing, restore, full-screen report, category counts, filtering, saved sort order and native list scrolling.', screenshotPath)
}
