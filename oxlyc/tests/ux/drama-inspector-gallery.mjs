import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, readdirSync, utimesSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const projectId = 'drama-gallery-test'

async function seedGallery(page, temp) {
  const { asset, images } = await page.evaluate(async id => {
    const api = window.oxlycDesktop
    await api.projects.create({ id, name: '选图空间验收', payload: { generationCanvas: { nodes: [], edges: [], groups: [], selectedNodeIds: [] } } })
    const { document: original } = await api.dramaAssets.read('drama-original-test')
    const asset = original.library.assets.find(a => a.category === 'scene' && !a.archived)
    asset.dependencies = [{ sourceId: null, sourceName: '外部现场参考', editPrompt: '保持场地结构' }]
    const result = await api.dramaAssets.write(id, 0, { ...original, library: original.library, generation: {}, layout: {} })
    if (!result.ok) throw Error('Could not seed gallery fixture')
    const canvas = document.createElement('canvas')
    const images = Array.from({ length: 14 }, (_, i) => {
      canvas.width = i % 2 ? 360 : 660
      canvas.height = i % 2 ? 560 : 350
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = 'hsl(' + i * 19 + ' 25% 40%)'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.strokeStyle = 'white'
      ctx.strokeRect(2, 2, canvas.width - 4, canvas.height - 4)
      ctx.fillStyle = 'white'
      ctx.font = '36px sans-serif'
      ctx.fillText(String(i + 1), 30, 65)
      return canvas.toDataURL('image/png').split(',')[1]
    })
    return { asset, images }
  }, projectId)
  const projects = path.join(temp, 'projects')
  const project = readdirSync(projects, { withFileTypes: true }).filter(e => e.isDirectory())
    .find(e => {
      const data = path.join(projects, e.name, '.oxlyc/project.json')
      return existsSync(data) && JSON.parse(readFileSync(data, 'utf8')).id === projectId
    })
  assert.ok(project, 'Fixture catalog is in the test project root')
  const samples = path.join(projects, project.name, '图库验收')
  mkdirSync(samples, { recursive: true })
  images.forEach((img, index) => {
    const file = path.join(samples, '场地参考-' + (index + 1) + '.png')
    writeFileSync(file, Buffer.from(img, 'base64'))
    const modified = new Date(Date.UTC(2026, 0, index === 6 ? 20 : index + 1))
    utimesSync(file, modified, modified)
  })
  // The project was created through the fixture bridge, outside the renderer's project list.
  await page.evaluate(id => { location.hash = '/studio?projectId=' + encodeURIComponent(id) }, projectId)
  await page.reload()
  await page.waitForURL(url => url.href.includes('projectId=' + projectId))
  await page.locator('.workbench-shell__body[aria-busy="false"]').waitFor()
  await page.getByText('选图空间验收', { exact: true }).first().waitFor()
  await page.getByRole('button', { name: '画布', exact: true }).click()
  await page.locator('.generation-canvas-v2__stage').hover()
  await page.getByRole('button', { name: '全剧资产库', exact: true }).click()
  return asset
}

export async function verifyAssetGallery(page, temp) {
  const asset = await seedGallery(page, temp)
  const library = page.locator('dialog.drama-workspace')
  const open = library.locator('[id="drama-card-' + asset.id + '"] .drama-name')
  const manage = library.getByRole('button', { name: '管理资产', exact: true })
  const add = library.locator('.drama-studio-sources').getByRole('button', { name: '从项目素材选择', exact: true })
  const closeInspector = library.getByRole('button', { name: '关闭资产详情' })
  const gallery = library.locator('.drama-asset-gallery')
  const tiles = gallery.locator('[data-asset-picker-item]')
  const search = gallery.getByRole('searchbox')
  const record = () => page.evaluate(async ({ id, assetId }) =>
    (await window.oxlycDesktop.dramaAssets.read(id)).document.generation[assetId], { id: projectId, assetId: asset.id })
  await library.getByRole('button', { name: '资产档案', exact: true }).click()
  await library.getByRole('button', { name: '总览', exact: true }).click()
  await open.click()
  await add.click()
  await tiles.first().waitFor()
  assert.equal(await search.evaluate(el => document.activeElement === el), true)
  await search.fill('场地参考-')
  await tiles.nth(13).waitFor({ state: 'attached' })
  assert.deepEqual(await tiles.locator('strong').allTextContents(),
    [7, 14, 13, 12, 11, 10, 9, 8, 6, 5, 4, 3, 2, 1].map(i => '场地参考-' + i + '.png'))
  await search.fill('')
  const [shell, panel, tile] = await Promise.all([library.locator('.drama-gallery-dialog'), gallery, tiles.first()].map(el => el.boundingBox()))
  assert.ok(shell && panel && tile && panel.width >= shell.width * .85 && panel.height > 350 && tile.width >= 122,
    'The gallery uses the dialog width and presents identifiable thumbnails')
  const density = gallery.getByRole('button', { name: '大缩略图' })
  await density.click()
  assert.equal(await density.getAttribute('aria-pressed'), 'true')
  assert.ok((await tiles.first().boundingBox()).width >= tile.width * 1.35, 'Large gallery previews visibly increase the tile size')
  await density.click()
  const viewer = page.locator('.image-preview-dialog[role=dialog]')
  await search.focus()
  await search.hover()
  await page.keyboard.press('Space')
  assert.equal(await search.inputValue(), ' ')
  await search.fill('')
  const secondTile = tiles.nth(1)
  for (const focused of [search, tiles.first()]) {
    await focused.focus()
    await secondTile.hover()
    assert.equal(await focused.evaluate(el => el.ownerDocument.activeElement === el), true)
    await page.keyboard.press('Space')
    await viewer.waitFor()
    assert.equal(await viewer.locator('img').getAttribute('src'), await secondTile.getAttribute('data-drama-preview-src'))
    await page.keyboard.press('Escape')
    await viewer.waitFor({ state: 'hidden' })
  }
  assert.equal(await record(), undefined, 'Inspecting thumbnails preserves the library')
  await search.fill('场地参考-14')
  await tiles.getByText('场地参考-14.png', { exact: true }).first().waitFor()
  assert.equal(await tiles.count(), 1)
  const thumbnail = tiles.first().locator('img')
  await thumbnail.evaluate(img => img.decode())
  assert.equal(await thumbnail.evaluate(img => getComputedStyle(img).objectFit), 'contain')
  await search.fill('没有这样一张图')
  await tiles.first().waitFor({ state: 'hidden' })
  await page.keyboard.press('Escape')
  await gallery.waitFor({ state: 'hidden' })
  // The gallery restores focus on the first animation frame after unmount.
  await add.and(page.locator(':focus')).waitFor({ timeout: 3000 })
  assert.equal(await add.evaluate(el => document.activeElement === el), true)
  assert.equal(await record(), undefined)

  await add.click()
  await search.fill('场地参考-14')
  await tiles.first().click()
  await gallery.getByRole('button', { name: '添加 1 张候选图', exact: true }).click()
  await gallery.waitFor({ state: 'hidden' })
  assert.equal((await record()).history.length, 1)
  await manage.click()
  const versions = library.locator('.inspector-history')
  await versions.locator('.drama-preview-picture').first().click()
  assert.equal(await viewer.count(), 0)
  await page.keyboard.press('Space')
  await viewer.waitFor()
  assert.ok(!(await record()).selected)
  await page.keyboard.press('Escape')
  await viewer.waitFor({ state: 'hidden' })
  await versions.locator('.drama-choice-writing > summary').first().click()
  assert.equal(await versions.locator('.drama-choice-writing > p').count(), 0, 'An imported picture has no recorded generation prompt')
  await versions.getByRole('button', { name: '编辑提示词', exact: true }).waitFor()
  await closeInspector.click()

  const grip = library.getByRole('button', { name: '调整资产库窗口大小' })
  const corner = await grip.boundingBox()
  const wide = await library.boundingBox()
  const x = corner.x + corner.width / 2, y = corner.y + corner.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x - Math.max(0, wide.width - 550), y - Math.max(0, wide.height - 470), { steps: 7 })
  await page.mouse.up()
  await library.getByRole('button', { name: '总览', exact: true }).click()
  await library.getByRole('searchbox', { name: '搜索资产' }).fill(asset.name)
  await open.click()
  await manage.click()
  const deps = library.locator('.inspector-dependencies')
  await deps.locator('summary').click()
  await deps.getByRole('button', { name: '绑定参考图' }).click()
  await search.fill('场地参考-11')
  await tiles.first().waitFor()
  const clip = await gallery.evaluate(el => ({ width: el.clientWidth, scroll: el.scrollWidth, height: el.clientHeight }))
  assert.ok(clip.width > 410 && clip.scroll <= clip.width + 1 && clip.height >= 260)
  await gallery.screenshot({ path: path.join(temp, 'gallery-compact.png') })
  await tiles.first().click()
  await gallery.waitFor({ state: 'hidden' })
  const saved = await record()
  assert.ok(saved.externalReferences['外部现场参考']?.url)
  assert.equal(saved.history.length, 1)
  await closeInspector.click()
  await grip.press('Enter')
  console.log('Verified wide and compact gallery, full-image framing, search, cancellation, preview, candidate and reference actions.')
}
