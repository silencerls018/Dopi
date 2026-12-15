import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const projectId = 'drama-ui-test'
const assetName = '林岚·雨衣'
const require = createRequire(import.meta.url)

export async function seedCanvasImage(page) {
  const { importDramaMasterTable } = require('../../dist-electron/shared/drama/model.js')
  const library = importDramaMasterTable({ meta: { title: '图片版本放入画布验收' }, roles: [], rows: [], scene_index: [],
    assets: { 人物资产: [[assetName, '', '灰色雨衣造型']], 场景资产: [], 道具资产: [] } })
  return page.evaluate(async ({ projectId, assetName, library }) => {
    const bridge = window.oxlycDesktop
    const asset = library.assets.find(row => row.name === assetName)
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 32
    const paint = (name, color) => {
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = color
      ctx.fillRect(0, 0, 32, 32)
      return bridge.dramaAssets.image(projectId, name, canvas.toDataURL())
    }
    const approved = await paint('正式定稿.png', '#183658')
    const candidate = await paint('另一个候选版本.png', '#dcb241')
    const saved = await bridge.dramaAssets.write(projectId, 0, { version: 1, library, layout: {}, generation: {
      [asset.id]: { status: 'ready', selected: approved, history: [candidate, approved] },
    } })
    if (!saved.ok) throw Error('Could not seed isolated placement fixture')
    const record = await bridge.projects.read(projectId)
    const note = (id, title) => ({ id, kind: 'text', title, categoryId: 'shots', prompt: '用户已有的场景说明',
      position: { x: 180, y: 80 }, status: 'idle' })
    const first = { nodes: [note('one-note', '第一场旧节点'), { id: 'existing-final', kind: 'asset', title: assetName,
      categoryId: 'cast', position: { x: 300, y: 450 }, result: { id: 'approved', type: 'image', url: approved.url },
      meta: { dramaAssetId: asset.id, dramaImageVersionId: asset.id + ':image:' + encodeURIComponent(approved.mediaKey) } }],
      edges: [], groups: [], selectedNodeIds: [] }
    const second = { nodes: [note('two-note', '第二场旧节点')], edges: [], groups: [], selectedNodeIds: [] }
    record.payload = { ...record.payload, activeGenerationCanvasId: 'canvas-1-1', generationCanvas: first,
      generationCanvases: [{ id: 'canvas-1-1', name: '1-1', createdAt: 1, updatedAt: 1, snapshot: first },
        { id: 'canvas-1-2', name: '1-2', createdAt: 1, updatedAt: 1, snapshot: second }] }
    await bridge.projects.save(projectId, record)
    return { assetId: asset.id, approved, candidate }
  }, { projectId, assetName, library })
}

export async function verifyCanvasImagePlacement({ app, page, fixture, native, pageErrors }) {
  if (!native) {
    const originalOpen = () => {
      const open = window.open.bind(window)
      window.open = (url, name, features) => name === 'oxlyc-drama-library' ? null : open(url, name, features)
    }
    await page.addInitScript(originalOpen)
    await page.evaluate(originalOpen)
  }
  const entry = page.getByRole('button', { name: '全剧资产库', exact: true })
  const open = async () => {
    if (!native) { await entry.click(); return page }
    const opened = app.waitForEvent('window')
    await entry.click()
    const child = await opened
    child.on('pageerror', error => pageErrors.push(error.message))
    return child
  }
  const libraryPage = await open()
  const lib = libraryPage.locator('dialog.drama-workspace')
  const candidate = lib.getByRole('region', { name: '图片版本', exact: true }).locator('[data-image-role="candidate"]')
  const add = candidate.getByRole('button', { name: /添加到当前画布$/ })
  const details = async () => {
    await lib.getByRole('button', { name: '查看 ' + assetName, exact: true }).click()
    await candidate.waitFor()
    assert.equal(await candidate.locator('img').getAttribute('src'), fixture.candidate.url)
    return candidate.locator('.drama-choice-caption strong').innerText()
  }
  const expectedTitle = await details()
  const read = () => page.evaluate(async ({ projectId, assetId }) => {
    const bridge = window.oxlycDesktop
    const { payload } = await bridge.projects.read(projectId)
    const generation = (await bridge.dramaAssets.read(projectId)).document.generation[assetId]
    return { generation, canvasId: payload.activeGenerationCanvasId, canvases: Object.fromEntries(payload.generationCanvases.map(canvas => [
      canvas.id, canvas.id === payload.activeGenerationCanvasId ? payload.generationCanvas : canvas.snapshot,
    ])) }
  }, { projectId, assetId: fixture.assetId })
  const waitForNode = async scene => {
    const deadline = Date.now() + 18000
    while (Date.now() < deadline) {
      const state = await read()
      const node = state.canvases[scene].nodes.find(node => node.result?.url === fixture.candidate.url && !node.meta?.classificationMirrorOf)
      if (state.canvasId === scene && node) return node
      await new Promise(resolve => setTimeout(resolve, 200))
    }
    assert.fail('Candidate node was not persisted in ' + scene)
  }
  const before = await read()
  await add.click()
  await candidate.getByText(/已添加到.*1-1/).waitFor()
  const first = await waitForNode('canvas-1-1')
  assert.equal(first.title, expectedTitle)
  assert.equal(first.result.url, fixture.candidate.url)
  assert.equal(first.meta.dramaImageVersionId, fixture.assetId + ':image:' + encodeURIComponent(fixture.candidate.mediaKey))
  assert.equal(first.meta.dramaAssetId, first.meta.dramaImageVersionId)
  assert.equal(first.meta.dramaDisplayName, expectedTitle)
  assert.equal(first.meta.referenceTag, '@' + expectedTitle)
  assert.equal(first.meta.visualTag, 'character')
  const source = (state, scene) => state.canvases[scene].nodes.filter(node => node.result?.url === fixture.candidate.url && !node.meta?.classificationMirrorOf)
  await add.click()
  await candidate.getByText(/已定位.*1-1/).waitFor()
  const reused = await read()
  assert.deepEqual(source(reused, 'canvas-1-1').map(node => node.id), [first.id])
  assert.equal(source(reused, 'canvas-1-2').length, 0)
  assert.deepEqual(reused.generation, before.generation)
  const oldFinal = reused.canvases['canvas-1-1'].nodes.find(node => node.id === 'existing-final')
  assert.equal(oldFinal.result.url, fixture.approved.url)
  assert.deepEqual(oldFinal.position, { x: 300, y: 450 })
  await candidate.getByRole('button', { name: '查看画布', exact: true }).click()
  await page.locator('[data-node-id="' + first.id + '"][data-selected="true"]').first().waitFor()
  const switcher = page.locator('.canvas-scene-switcher__trigger')
  await switcher.hover()
  await page.locator('.canvas-scene-menu').getByRole('menuitem', { name: '1-2', exact: true }).click()
  await page.locator('.canvas-scene-switcher__name').filter({ hasText: '1-2' }).waitFor()
  if (!native) {
    await entry.click()
    if (!await candidate.isVisible()) await details()
  } else {
    await libraryPage.bringToFront()
    assert.ok(await candidate.isVisible(), 'The independent asset library stays on the same candidate after switching canvas')
  }
  await add.click()
  await candidate.getByText(/已添加到.*1-2/).waitFor()
  const second = await waitForNode('canvas-1-2')
  assert.notEqual(second.id, first.id)
  assert.equal(second.title, expectedTitle)
  assert.equal(second.meta.dramaImageVersionId, first.meta.dramaImageVersionId)
  const after = await read()
  assert.deepEqual(after.generation, before.generation)
  assert.deepEqual(source(after, 'canvas-1-1').map(node => node.id), [first.id])
  assert.deepEqual(source(after, 'canvas-1-2').map(node => node.id), [second.id])
  for (const [scene, id] of [['canvas-1-1','one-note'], ['canvas-1-2','two-note']]) {
    assert.equal(after.canvases[scene].nodes.find(node => node.id === id)?.prompt, '用户已有的场景说明')
    assert.deepEqual(after.canvases[scene].edges, before.canvases[scene].edges)
  }
  console.log('PASS ' + (native ? 'independent library window' : 'embedded library') + ': clicked candidate uses its own version and name, repeat locates the node, switching canvas creates one local copy and preserves existing nodes and the library final.')
}
