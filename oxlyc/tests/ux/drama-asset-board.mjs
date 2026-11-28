import assert from 'node:assert/strict'

export async function verifyCharacterWardrobe(lib) {
  const roles = lib.getByRole('button', { name: /^角色\s*\d+/ })
  await roles.click()
  const wardrobe = lib.locator('.character-wardrobe')
  const groups = wardrobe.locator('section[data-character-group]')
  const looks = wardrobe.locator('[data-character-look]')
  const group = name => groups.filter({ has: lib.page().getByRole('heading', { level: 2, name, exact: true }) })
  await wardrobe.waitFor()
  assert.match(await roles.innerText(), /2\s*组.*4\s*套/s)
  assert.equal(await groups.count(), 2)
  assert.equal(await group('林岚').locator('[data-character-look]').count(), 3)
  assert.equal(await group('周叔').locator('[data-character-look]').count(), 1)
  assert.equal(new Set(await looks.evaluateAll(nodes => nodes.map(node => node.dataset.characterLook))).size, 4)
  const search = lib.getByRole('searchbox', { name: '搜索资产' })
  await search.fill('林岚')
  assert.equal(await groups.count(), 1)
  assert.equal(await looks.count(), 3)
  await search.fill('湿发湿袖')
  assert.equal(await looks.count(), 1)
  assert.equal(await group('林岚').count(), 1)
  await looks.locator('.wardrobe-look-open').click()
  assert.equal(await lib.locator('.drama-inspector').getByLabel('资产名称', { exact: true }).inputValue(), '林岚02')
  await lib.getByRole('button', { name: '关闭资产详情' }).click()
  await search.fill('')
  const scene = lib.getByRole('combobox', { name: '筛选场次' })
  await scene.selectOption('02')
  assert.equal(await groups.count(), 2)
  assert.equal(await looks.count(), 2)
  await lib.getByRole('button', { name: '自由画布', exact: true }).click()
  assert.equal(await lib.locator('.drama-board .drama-card[id]').count(), 2)
  await lib.getByRole('button', { name: '按角色', exact: true }).click()
  assert.equal(await looks.count(), 2)
  await scene.selectOption({ index: 0 })
  await lib.getByRole('button', { name: /^全部\s*\d+/ }).click()
}

export async function verifyFilteredAssetDrag({ page, lib, projectId, query, reopenLibrary }) {
  const cards = lib.locator('.drama-card[id]')
  const roles = lib.getByRole('button', { name: /^角色\s*\d+/ })
  await roles.click()
  await lib.getByRole('button', { name: '自由画布', exact: true }).click()
  await page.waitForFunction(() => {
    const cards = Array.from(document.querySelectorAll('.drama-board .drama-card[id]'))
    return new Set(cards.map(card => card.offsetLeft)).size >= 2
  })
  const search = lib.getByRole('searchbox', { name: '搜索资产' })
  await search.fill(query)
  const card = cards.first()
  const domId = await card.getAttribute('id')
  const assetId = domId.slice('drama-card-'.length)
  const position = () => card.evaluate(element => ({ x: element.offsetLeft, y: element.offsetTop }))
  const waitForPosition = async point => {
    await page.waitForFunction(({ domId, point }) => {
      const element = document.getElementById(domId)
      return element && element.offsetLeft === point.x && element.offsetTop === point.y
    }, { domId, point })
  }
  const waitForSave = async point => {
    await page.waitForFunction(async ({ projectId, assetId, point }) => {
      const { document } = await window.oxlycDesktop.dramaAssets.read(projectId)
      const saved = document.layout[assetId]
      return point ? saved?.x === point.x && saved?.y === point.y : !saved
    }, { projectId, assetId, point }, { polling: 100 })
  }

  const preview = card.locator('.drama-art')
  await preview.scrollIntoViewIfNeeded()
  const origin = await position()
  const board = lib.locator('.drama-board')
  const plane = lib.locator('.drama-plane')
  const mainCanvas = page.locator('.generation-canvas-v2__canvas')
  const mainCamera = await mainCanvas.evaluate(el => el.style.transform)
  const planeBox = await plane.boundingBox()
  const handle = await preview.boundingBox()
  assert.ok(handle && planeBox)
  const start = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 }
  await page.mouse.move(start.x, start.y)
  await page.mouse.wheel(0, -120)
  await page.waitForFunction(() => Number(document.querySelector('.drama-board')?.dataset.zoom) > 1)
  const zoom = Number(await board.getAttribute('data-zoom'))
  const scaled = await plane.boundingBox()
  assert.ok(scaled)
  assert.ok(Math.abs((start.x - scaled.x) / zoom - (start.x - planeBox.x)) < 1, 'zoom keeps pointer X anchored')
  assert.ok(Math.abs((start.y - scaled.y) / zoom - (start.y - planeBox.y)) < 1, 'zoom keeps pointer Y anchored')
  // Persist the drag distance in board coordinates even when the display is enlarged.
  const target = { x: origin.x + Math.round(36 / zoom), y: origin.y + Math.round(32 / zoom) }
  await page.mouse.down()
  await page.mouse.move(start.x + 36, start.y + 32, { steps: 5 })
  await waitForPosition(target)
  await page.mouse.up()
  await waitForSave(target)
  assert.equal(await lib.locator('.drama-inspector').count(), 0)
  await lib.getByRole('button', { name: '重置画布视图', exact: true }).click()
  await page.waitForFunction(() => Number(document.querySelector('.drama-board')?.dataset.zoom) === 1)
  assert.equal(await mainCanvas.evaluate(el => el.style.transform), mainCamera)

  await reopenLibrary()
  await roles.click()
  await lib.getByRole('button', { name: '自由画布', exact: true }).click()
  await search.fill(query)
  await waitForPosition(target)
  await lib.locator('summary').filter({ hasText: '整理布局' }).click()
  await lib.getByRole('button', { name: '恢复当前节点自动排列', exact: true }).click()
  await waitForSave(null)
  await waitForPosition(origin)
  await lib.getByRole('button', { name: '撤销排列', exact: true }).click()
  await waitForSave(target)
  await waitForPosition(target)

  await card.getByRole('button', { name: '拖动节点' }).press('ArrowRight')
  const nudged = { x: target.x + 8, y: target.y }
  await waitForSave(nudged)
  await waitForPosition(nudged)

  await preview.click()
  await lib.locator('.drama-inspector').waitFor()
  await lib.getByRole('button', { name: '关闭资产详情' }).click()
  await search.fill('')
  await lib.getByRole('button', { name: /^全部\s*\d+/ }).click()
}
