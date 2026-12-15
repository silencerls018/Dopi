import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const project = 'drama-ui-test'
const require = createRequire(import.meta.url)

export async function seedVideoCardSwitch(page) {
  const { importDramaMasterTable } = require('../../dist-electron/shared/drama/model.js')
  const library = importDramaMasterTable({ meta: { title: '既有视频定稿同步' }, roles: [], rows: [], scene_index: [],
    assets: { 人物资产: [['Valeria（订婚宴礼服）', '', '银色礼服']], 场景资产: [], 道具资产: [] } })
  return page.evaluate(async ({ project, library }) => {
    const api = window.oxlycDesktop
    const card = library.assets.find(asset => asset.canonicalName === 'Valeria（订婚宴礼服）')
    Object.assign(card, { name: 'Valeria Vance', sourceName: 'Valeria Vance', subject: 'Valeria Vance', subjectId: 'role:VALERIA' })
    const picture = document.createElement('canvas')
    picture.width = picture.height = 96
    const colors = { stale: '#d82b26', approved: '#2962c0', provisional: '#e8bd26', candidate: '#24b644', manual: '#bf40d4', pinned: '#149a98' }
    const files = {}
    for (const [name, color] of Object.entries(colors)) {
      const ctx = picture.getContext('2d')
      ctx.fillStyle = color
      ctx.fillRect(0, 0, 96, 96)
      files[name] = await api.dramaAssets.image(project, name + '.png', picture.toDataURL())
    }
    const { approved, candidate, stale, manual } = files
    const saved = await api.dramaAssets.write(project, 0, { version: 1, library, generation: {
      [card.id]: { status: 'ready', selected: approved, history: [approved, files.provisional, candidate, files.pinned] },
    }, layout: {} })
    if (!saved.ok) throw Error('Unable to seed the library')
    const mention = url => '@[asset:' + encodeURIComponent(url) + ']'
    const vertices = ['existing-shot', 'existing-second', 'existing-third', 'named-shot'].map((id, index) => ({
      id, kind: 'video', title: '测试镜头 ' + (index + 1), status: 'idle', categoryId: 'shots',
      position: { x: id === 'named-shot' ? 640 : 40 + index * 900, y: 40 }, size: { width: 350, height: 200 },
      prompt: '[素材引用]\n' + (id === 'named-shot' ? '@Valeria；' : mention(stale.url) + ' Valeria；') +
        '\n' + mention(manual.url) + ' 手动构图参考。\n[镜头运动]\n缓慢推镜。',
      meta: { modelKey: 'seedance-2.5', modelVendor: 'sixhome', vendor: 'sixhome', archetype: { id: 'sixhome-video', modeId: 'reference' },
        verifyVideoCardMentions: true, inlineComposerWidth: 540, videoAssetBindings: [{ id: card.id, name: card.name, tag: card.name }] },
    }))
    const pinnedId = card.id + ':image:' + encodeURIComponent(files.pinned.mediaKey)
    const pinnedPrompt = '[素材引用]\n' + mention(files.pinned.url) + ' Valeria；\n[镜头运动]\n平视。'
    vertices.push({ ...vertices[0], id: 'pinned-shot', title: '指定图片版本的镜头', position: { x: 2700, y: 440 },
      prompt: pinnedPrompt, meta: { ...vertices[0].meta, videoAssetBindings: [{ id: pinnedId, tag: card.name, name: card.name, imageUrl: files.pinned.url }] } })
    const snapshot = { nodes: vertices, edges: [], groups: [], selectedNodeIds: [] }
    const record = await api.projects.read(project)
    record.payload = { ...record.payload, generationCanvas: snapshot, activeGenerationCanvasId: 'scene-1-2',
      generationCanvases: [{ id: 'scene-1-2', name: '1-2', createdAt: 1, updatedAt: 1, snapshot }] }
    await api.projects.save(project, record)
    return { files, colors, cardId: card.id, pinnedId, pinnedPrompt }
  }, { project, library })
}

export async function checkImage(app, image, expected, context, failures) {
  await image.waitFor()
  const expectedPixel = [1, 3, 5].map(start => parseInt(expected.slice(start, start + 2), 16))
  const deadline = Date.now() + 4000
  let pixel
  do {
    await image.evaluate(img => img.decode())
    const encoded = (await image.screenshot()).toString('base64')
    pixel = await app.evaluate(({ nativeImage }, data) => {
      const bitmap = nativeImage.createFromBuffer(Buffer.from(data, 'base64'))
      const { width, height } = bitmap.getSize()
      const offset = 4 * (Math.floor(height / 2) * width + Math.floor(width / 2))
      const bytes = bitmap.toBitmap()
      return [bytes[offset + 2], bytes[offset + 1], bytes[offset]]
    }, encoded)
    if (expectedPixel.every((value, i) => Math.abs(value - pixel[i]) <= 8)) return
    await image.page().waitForTimeout(120)
  } while (Date.now() < deadline)
  failures.push(context + ' expected ' + expected + ', rendered RGB ' + JSON.stringify(pixel))
}

export async function openVideoEditor(page, id) {
  const node = page.locator('[data-node-id="' + id + '"]').first()
  await node.click()
  const preview = node.locator('.node-inline-composer__prompt-preview')
  if (await preview.isVisible()) await preview.click()
  await node.locator('[contenteditable="true"]').first().waitFor()
  return node
}

export async function openDramaCard(app, page, pageErrors, name) {
  const opened = app.waitForEvent('window')
  await page.getByRole('button', { name: '全剧资产库', exact: true }).click()
  const child = await opened
  child.on('pageerror', error => pageErrors.push(error.message))
  const lib = child.locator('dialog.drama-workspace')
  await lib.getByRole('button', { name: '查看 ' + name, exact: true }).click()
  return { child, lib }
}

export async function setFinal({ child, lib }, url) {
  const candidate = lib.locator('[data-image-role="candidate"]').filter({ has: child.locator('img[src="' + url + '"]') })
  await candidate.locator('button.drama-choice-select').click()
  await lib.locator('.inspector-selected[src="' + url + '"]').waitFor()
  await lib.getByRole('button', { name: '关闭资产详情' }).click()
  await child.close()
}

export async function captureVideoRequest(app, editor) {
  const index = await app.evaluate(() => globalThis.videoCardRuns?.length ?? 0)
  await editor.locator('[data-inline-generate]').click()
  for (let i = 0; i < 50; i++) {
    const payload = await app.evaluate((_, n) => globalThis.videoCardRuns?.[n], index)
    if (payload) return payload.request
    await editor.page().waitForTimeout(100)
  }
  assert.fail('The real video composer did not reach the offline task handler')
}

export async function verifyVideoCardSwitch(app, page, fixture, pageErrors) {
  const { files, colors } = fixture
  const failures = []
  const openEditor = (id = 'existing-shot') => openVideoEditor(page, id)
  const openCard = () => openDramaCard(app, page, pageErrors, 'Valeria Vance')
  async function verifyEditor(node, key, phase) {
    const rail = node.locator('.node-prompt-reference-rail [data-asset-reference-tile] img')
    const mentions = node.locator('.ProseMirror [data-asset-mention] img')
    for (const [field, images] of [['素材栏', rail], ['@ 标签', mentions]]) {
      await images.nth(1).waitFor()
      assert.equal(await images.count(), 2, 'Show one managed card and one independent reference')
      await checkImage(app, images.nth(0), colors[key], phase + ' / ' + field, failures)
      await checkImage(app, images.nth(1), colors.manual, phase + ' / ' + field + ' / manual reference', failures)
    }
  }
  await verifyEditor(await openEditor(), 'approved', '首次打开已有镜头')
  const { child, lib } = await openCard()
  const provisional = lib.locator('[data-image-role="candidate"]').filter({ has: child.locator('img[src="' + files.provisional.url + '"]') })
  await provisional.getByRole('button', { name: '暂用此图', exact: true }).click()
  await lib.locator('.inspector-provisional[src="' + files.provisional.url + '"]').waitFor()
  await page.bringToFront()
  await verifyEditor(await openEditor(), 'approved', '暂用仍保持已定稿的图')
  await child.bringToFront()
  await setFinal({ child, lib }, files.candidate.url)
  assert.equal((await page.evaluate(async ({project, id}) => (await window.oxlycDesktop.dramaAssets.read(project)).document.generation[id].selected.url,
    { project, id: fixture.cardId })), files.candidate.url)
  await verifyEditor(await openEditor(), 'candidate', '定稿')
  await page.reload()
  await page.locator('.generation-canvas-v2__stage').waitFor()
  const node = await openEditor()
  await verifyEditor(node, 'candidate', '重开')
  const expected = [files.candidate.url, files.manual.url]
  for (const [index, id] of ['existing-shot', 'named-shot'].entries()) {
    const editor = index ? await openEditor(id) : node
    const request = await captureVideoRequest(app, editor)
    for (const [field, actual] of [['referenceImages', request.extras.referenceImages], ['reference_image_urls', request.extras.archetypeInput.reference_image_urls]]) {
      if (JSON.stringify(actual) !== JSON.stringify(expected)) failures.push(id + ' / ' + field + ' ' +
        JSON.stringify(actual?.map(url => Object.keys(files).find(key => files[key].url === url) || 'unknown')))
    }
    if (!/@图1/u.test(request.prompt) || !/@图2/u.test(request.prompt)) failures.push(id + ' / submitted prompt missing numbered references')
  }
  const savedNodes = await page.evaluate(async project => (await window.oxlycDesktop.projects.read(project)).payload.generationCanvas.nodes, project)
  for (const id of ['existing-second', 'existing-third']) {
    const prompt = savedNodes.find(node => node.id === id)?.prompt
    assert.ok(prompt?.includes(encodeURIComponent(files.candidate.url)), 'Unopened video follows the new final image: ' + id)
    assert.ok(prompt.includes(encodeURIComponent(files.manual.url)), 'Unopened video keeps its independent reference: ' + id)
  }
  await setFinal(await openCard(), files.approved.url)
  await verifyEditor(await openEditor(), 'approved', '再次更换定稿')
  const pinned = savedNodes.find(node => node.id === 'pinned-shot')
  assert.equal(pinned.prompt, fixture.pinnedPrompt)
  assert.equal(pinned.meta.videoAssetBindings[0].id, fixture.pinnedId)
  assert.equal(await app.evaluate(() => globalThis.videoCardRuns.length), 2)
  assert.deepEqual(failures, [])
  console.log('PASS: Final image through legacy video binding, two visible thumbnails and chips, reload, and offline video input. Independent reference preserved.')
}
