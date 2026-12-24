import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const project = 'drama-ui-test'
const require = createRequire(import.meta.url)

export async function seedVideoCardSwitch(page, classified = false) {
  const { importDramaMasterTable } = require('../../dist-electron/shared/drama/model.js')
  const library = importDramaMasterTable({ meta: { title: '既有视频定稿同步' }, roles: [], rows: [], scene_index: [],
    assets: { 人物资产: [['Valeria（订婚宴礼服）', '', '银色礼服']], 场景资产: [['远空（残骸）', '', '星云']], 道具资产: [] } })
  return page.evaluate(async ({ project, library, classified, conflict }) => {
    const api = window.oxlycDesktop
    const card = library.assets.find(asset => asset.canonicalName === 'Valeria（订婚宴礼服）')
    const scene = library.assets.find(asset => asset.canonicalName === '远空（残骸）')
    scene.name = '远空'
    Object.assign(card, { name: 'Valeria Vance', sourceName: 'Valeria Vance', subject: 'Valeria Vance', subjectId: 'role:VALERIA' })
    const picture = document.createElement('canvas')
    picture.width = picture.height = 96
    const colors = { stale: '#d82b26', approved: '#2962c0', provisional: '#e8bd26', candidate: '#24b644', manual: '#bf40d4', pinned: '#149a98', space: '#235858' }
    const files = {}
    for (const [name, color] of Object.entries(colors)) {
      const ctx = picture.getContext('2d')
      ctx.fillStyle = color
      ctx.fillRect(0, 0, 96, 96)
      files[name] = await api.dramaAssets.image(project, name + '.png', picture.toDataURL())
    }
    const { approved, candidate, stale, manual } = files
    const bytes = await (await new Promise(resolve => picture.toBlob(resolve, 'image/png'))).arrayBuffer()
    const copy = await api.assets.importFile({ projectId: project, fileName: '换名副本.png', bytes, kind: 'upload', contentType: 'image/png' })
    const saved = await api.dramaAssets.write(project, 0, { version: 1, library,
      ...(classified && { appliedAnalysisTasks: ['published-analysis'] }), generation: {
      [card.id]: { status: 'ready', selected: approved, ...(!classified && { provisional: files.provisional }),
        history: [approved, files.provisional, candidate, files.pinned] },
      [scene.id]: { status: 'ready', selected: files.space, history: [files.space] },
    }, layout: {} })
    if (!saved.ok) throw Error('Unable to seed the library')
    const mention = url => '@[asset:' + encodeURIComponent(url) + ']'
    const vertices = ['existing-shot', 'existing-second', 'existing-third', 'named-shot'].map((id, index) => ({
      id, kind: 'video', title: '测试镜头 ' + (index + 1), status: 'idle', categoryId: 'shots',
      position: { x: id === 'named-shot' ? 640 : 40 + index * 900, y: 40 }, size: { width: 350, height: 200 },
      // The opened shot already uses its approved file. Other shots still carry an older URL.
      prompt: '[素材引用]\n' + (id === 'named-shot' ? '@Valeria；' : mention(id === 'existing-shot' ? approved.url : stale.url) + ' Valeria；') +
        '\n' + mention(manual.url) + ' 手动构图参考。\n[镜头运动]\n缓慢推镜。',
      meta: { modelKey: 'seedance-2.5', modelVendor: 'sixhome', vendor: 'sixhome', archetype: { id: 'sixhome-video', modeId: 'reference' },
        verifyVideoCardMentions: true, inlineComposerWidth: 540, videoAssetBindings: [{ id: card.id, name: card.name, tag: card.name }] },
    }))
    const pinnedId = card.id + ':image:' + encodeURIComponent(files.pinned.mediaKey)
    const pinnedPrompt = '[素材引用]\n' + mention(files.pinned.url) + ' Valeria；\n[镜头运动]\n平视。'
    vertices.push({ ...vertices[0], id: 'pinned-shot', title: '指定图片版本的镜头', position: { x: 2700, y: 440 },
      prompt: pinnedPrompt, meta: { ...vertices[0].meta, videoAssetBindings: [{ id: pinnedId, tag: card.name, name: card.name, imageUrl: files.pinned.url }] } })
    const empty = { id: 'empty', kind: 'image', title: scene.canonicalName, categoryId: 'scene', status: 'idle',
      position: { x: 20, y: 100 }, meta: { groupKey: 'board:scene:group', assetId: 'old-space' } }
    const imported = { ...vertices[0], id: 'imported', position: { x: 3700, y: 440 },
      prompt: '[素材引用]\n@远空 远空（残骸），星云；',
      meta: { ...vertices[0].meta, videoAssetBindings: [{ id: 'old-space', name: empty.title, tag: empty.title, nodeId: empty.id, canvasId: 'scene-1-2' }] } }
    const snapshot = { nodes: [...vertices, empty, imported], edges: [], groups: [], selectedNodeIds: [] }
    if (classified) {
      const duplicate = { ...empty, id: 'storyboard-copy', kind: 'asset', categoryId: 'shots', status: 'success',
        title: scene.name, position: { x: 700, y: 200 }, meta: {},
        result: { type: 'image', id: 'file-copy', url: copy.data.url, createdAt: 1 } }
      const target = { ...vertices[0], id: 'category-shot', title: '同名引用测试', prompt: '[素材引用]\n@远空 远空，星云；',
        meta: { ...vertices[0].meta, videoAssetBindings: [] } }
      snapshot.nodes = [duplicate, target, empty, imported]
      if (conflict) snapshot.nodes.unshift({ ...duplicate, id: 'another-file', position: { x: 1200, y: 600 },
        result: { ...duplicate.result, id: 'different', url: manual.url } })
    }
    const record = await api.projects.read(project)
    record.payload = { ...record.payload, generationCanvas: snapshot, activeGenerationCanvasId: 'scene-1-2',
      generationCanvases: [{ id: 'scene-1-2', name: '1-2', createdAt: 1, updatedAt: 1, snapshot }] }
    await api.projects.save(project, record)
    return { files, colors, cardId: card.id, pinnedId, pinnedPrompt, sceneId: scene.id, copy: copy.data.url, conflict }
  }, { project, library, classified, conflict: classified && process.argv.includes('--different-file') })
}

export async function verifyCategorySource(app, page, fixture, pageErrors) {
  const read = () => page.evaluate(async project => (await window.oxlycDesktop.projects.read(project)).payload.generationCanvases[0], project)
  async function saved(check) {
    const deadline = Date.now() + 12000
    let canvas
    do {
      canvas = await read()
      if (check(canvas)) return canvas
      await page.waitForTimeout(200)
    } while (Date.now() < deadline)
    throw Error(JSON.stringify({ links: canvas.dramaCategoryLinks, edges: canvas.snapshot.edges,
      target: canvas.snapshot.nodes.find(node => node.id === 'category-shot')?.prompt,
      choice: await page.locator('[data-magic-reference-popover="true"]').allTextContents(), pageErrors }))
  }
  const before = await saved(canvas => canvas.dramaCategoryLinks?.length >= 2)
  assert.equal(before.dramaCategoryLinks.find(row => row.assetId === fixture.sceneId)?.nodeId, 'empty')
  assert.equal(before.snapshot.nodes.find(row => row.id === 'empty').result.url, fixture.files.space.url)
  assert.equal(before.snapshot.nodes.filter(row => row.categoryId === 'scene').length, 1)
  assert.equal(before.snapshot.nodes.find(row => row.categoryId === 'cast' && row.result)?.result.url, fixture.files.approved.url)
  const video = await openVideoEditor(page, 'category-shot')
  await video.locator('[data-smart-reference-trigger]').click()
  if (fixture.conflict) {
    const options = page.locator('[data-magic-reference-popover="true"] section button[aria-pressed]')
    await options.first().waitFor()
    assert.equal(await options.count(), 2, 'Three nodes but only two distinct files')
    assert.equal((await read()).snapshot.edges.filter(edge => edge.target === 'category-shot').length, 0)
    await options.filter({ hasText: '分镜' }).click()
  }
  const wired = await saved(canvas => canvas.snapshot.edges.some(edge => edge.target === 'category-shot'))
  assert.deepEqual(wired.snapshot.edges.filter(edge => edge.target === 'category-shot').map(edge => edge.source),
    [fixture.conflict ? 'another-file' : 'empty'])
  assert.equal(wired.snapshot.nodes.find(node => node.id === 'storyboard-copy').result.url, fixture.copy)
  assert.equal(await page.locator('[data-magic-reference-popover="true"]').count(), 0)
  await page.reload()
  await page.locator('.generation-canvas-v2__stage').waitFor()
  const { child, lib } = await openDramaCard(app, page, pageErrors, '远空')
  if (process.argv.includes('--delete-library-card')) {
    await lib.getByRole('button', { name: '删除场景', exact: true }).click()
    const dialog = lib.locator('dialog.variant-confirm')
    await dialog.waitFor()
    assert.match(await dialog.innerText(), /1 个原节点.*2 个分镜/)
    await dialog.getByRole('button', { name: '确认删除' }).click()
    await dialog.waitFor({ state: 'detached' })
    const cleaned = await saved(canvas => !canvas.snapshot.nodes.some(node => node.id === 'empty'))
    assert.equal(cleaned.snapshot.edges.some(edge => edge.source === 'empty'), false)
    assert.equal(cleaned.dramaCategoryLinks.some(link => link.assetId === fixture.sceneId), false)
    assert.equal(cleaned.snapshot.nodes.find(node => node.id === 'storyboard-copy').result.url, fixture.copy)
    for (const id of ['category-shot', 'imported']) {
      const prompt = cleaned.snapshot.nodes.find(node => node.id === id).prompt
      assert.ok(!prompt.includes('@') && prompt.includes('星云'), prompt)
    }
    await child.close()
    await page.reload()
    await page.locator('.generation-canvas-v2__stage').waitFor()
    await page.getByRole('button', { name: '素材库', exact: true }).first().click()
    for (const prefix of ['retained:', 'storyboard-copy:']) {
      await page.locator('button[data-preview-asset-id^="' + prefix + '"][title="远空"]').waitFor({ timeout: 6000 })
    }
    const state = await page.evaluate(id => window.oxlycDesktop.dramaAssets.videoLibraryState(id), project)
    assert.ok(!state.cards.some(card => card.id === fixture.sceneId))
    assert.deepEqual(state.removed.find(card => card.id === fixture.sceneId)?.urls, [fixture.files.space.url])
    assert.deepEqual(await app.evaluate(() => globalThis.testTrash), [])
    console.log('PASS: confirmed library removal clears the original and shot, keeps the same-file copy and media across reload.')
    return
  }
  await lib.locator('[data-locate-drama-asset]').click()
  await page.locator('[data-node-id="empty"]').first().waitFor()
  assert.equal(await page.locator('[data-node-id="storyboard-copy"]').count(), 0)
  assert.deepEqual((await read()).dramaCategoryLinks, before.dramaCategoryLinks)
  await child.close()
  if (process.argv.includes('--delete-original') || process.argv.includes('--delete-material')) {
    await verifyCategoryDeletion(app, page, fixture, pageErrors, saved)
  }
  console.log(fixture.conflict ? 'PASS: two distinct choices for three same-name files, selected alternative saved.' :
    'PASS: published breakdown → classified files → one category wire across two paths → reload → locate from library.')
}

async function verifyCategoryDeletion(app, page, fixture, pageErrors, saved) {
  const file = fixture.files.space.url
  const version = () => page.evaluate(async ({ project, id }) =>
    (await window.oxlycDesktop.dramaAssets.read(project)).document.generation[id], { project, id: fixture.sceneId })
  const trash = () => app.evaluate(() => globalThis.testTrash)
  const material = page.getByRole('button', { name: '素材库', exact: true }).first()
  const tile = page.locator('button[data-preview-asset-id^="empty:"][title="远空"]')
  if (process.argv.includes('--delete-material')) {
    const open = async () => {
      if (!await tile.isVisible()) await material.click()
      await tile.click({ button: 'right' })
      await page.getByRole('menuitem', { name: '删除', exact: true }).click()
      await page.getByText(/文件将移到系统回收站/).waitFor()
    }
    await open()
    await page.getByRole('button', { name: '取消', exact: true }).last().click()
    assert.deepEqual(await trash(), [])
    assert.equal((await version()).selected.url, file)
    await open()
    await page.getByRole('button', { name: '删除', exact: true }).last().click()
    await tile.waitFor({ state: 'hidden' })
    const deadline = Date.now() + 5000
    while (!(await trash()).length && Date.now() < deadline) await page.waitForTimeout(100)
    const moved = await trash()
    assert.equal(moved.length, 1)
    assert.ok(moved[0].endsWith(file.split('/').pop()))
    await page.reload()
    await page.locator('.generation-canvas-v2__stage').waitFor()
    const cleared = await saved(canvas => !canvas.snapshot.edges.some(edge => edge.source === 'empty'))
    assert.equal(cleared.snapshot.nodes.find(node => node.id === 'empty').result?.url, undefined)
    assert.equal(cleared.snapshot.nodes.find(node => node.id === 'storyboard-copy').result.url, fixture.copy)
    assert.equal((await version()).selected, undefined)
    assert.equal((await version()).history.length, 0)
    console.log('PASS: cancel keeps the file, confirm cleans its references and recycles only the selected path.')
    return
  }
  const original = page.locator('[data-node-id="empty"]').first()
  await original.click()
  await page.keyboard.press('Delete')
  await original.waitFor({ state: 'hidden' })
  const removed = await saved(canvas => !canvas.snapshot.nodes.some(node => node.id === 'empty'))
  assert.equal(removed.snapshot.edges.some(edge => edge.source === 'empty'), false)
  const target = removed.snapshot.nodes.find(node => node.id === 'category-shot')
  assert.ok(!target.prompt.includes('@') && target.prompt.includes('星云'), target.prompt)
  assert.equal((await version()).selected, undefined)
  assert.deepEqual((await version()).history.map(image => image.url), [file])
  assert.deepEqual(await trash(), [])
  await page.keyboard.press('Control+z')
  await original.waitFor()
  await saved(canvas => canvas.snapshot.edges.some(edge => edge.source === 'empty'))
  assert.equal((await version()).selected.url, file)
  await page.keyboard.press('Control+y')
  await original.waitFor({ state: 'hidden' })
  await saved(canvas => canvas.dramaCategoryLinks.some(link => link.nodeId === 'empty' && link.awaitingFinal))
  await page.reload()
  await page.locator('.generation-canvas-v2__stage').waitFor()
  await material.click()
  await page.locator('button[data-preview-asset-id][title="远空-1"]').waitFor()
  await material.click()
  await page.mouse.move(1000, 500)
  await page.locator('[data-virtual-asset-grid="true"]').waitFor({ state: 'hidden' })
  const card = await openDramaCard(app, page, pageErrors, '远空')
  await card.lib.locator('[data-image-role="candidate"] img[src="' + file + '"]').waitFor()
  assert.equal(await card.lib.locator('[data-locate-drama-asset]').count(), 0)
  await setFinal(card, file)
  const restored = await saved(canvas => canvas.snapshot.nodes.some(node => node.categoryId === 'scene' && node.result?.url === file))
  assert.equal(restored.snapshot.nodes.filter(node => node.categoryId === 'scene').length, 1)
  assert.deepEqual(await trash(), [])
  console.log('PASS: removed original returns to candidates, undo/redo, reopen, manual browser retrieval and reapproval.')
}

export async function checkImage(app, image, expected, context, failures) {
  await image.waitFor()
  const expectedPixel = [1, 3, 5].map(start => parseInt(expected.slice(start, start + 2), 16))
  const deadline = Date.now() + 4000
  let pixel
  do {
    await image.evaluate(img => img.decode())
    // The editor replaces its thumbnail element when the selected version arrives.
    const screenshot = await image.screenshot().catch(error => {
      if (!String(error).includes('Element is not attached')) throw error
    })
    if (!screenshot) continue
    const encoded = screenshot.toString('base64')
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
  // A scene switch may replace the preview with the editable field between selection and click.
  await node.locator('.node-inline-composer__prompt-preview, .ProseMirror[contenteditable="true"]').first().click()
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
  assert.notEqual(fixture.copy, files.space.url)
  const copies = await page.evaluate(({ project, urls }) => window.oxlycDesktop.assets.identicalProjectImages(project, urls),
    { project, urls: [fixture.copy, files.space.url, files.manual.url] })
  assert.deepEqual(copies, [[fixture.copy, files.space.url]])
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
  const [child] = await Promise.all([
    app.waitForEvent('window', { timeout: 30000 }),
    page.locator('[data-category-reference="existing-shot"]').click(),
  ])
  child.on('pageerror', error => pageErrors.push(error.message))
  const lib = child.locator('dialog.drama-workspace')
  await lib.locator('.inspector-selected[src="' + files.approved.url + '"]').waitFor()
  // An upgraded project can have a different, temporary image for new video mentions.
  await lib.locator('.inspector-provisional[src="' + files.provisional.url + '"]').waitFor()
  const current = () => page.evaluate(async id => (await window.oxlycDesktop.dramaAssets.videoAssetDirectory('drama-ui-test')).find(row => row.id === id), fixture.cardId)
  assert.equal((await current()).imageUrl, files.provisional.url)
  assert.equal(await lib.getByRole('button', { name: '暂用此图', exact: true }).count(), 0)
  await page.bringToFront()
  await verifyEditor(await openEditor(), 'approved', '暂用仍保持已定稿的图')
  await child.bringToFront()
  await lib.getByRole('button', { name: '恢复用定稿', exact: true }).click()
  await lib.locator('[data-image-role="candidate"] img[src="' + files.provisional.url + '"]').waitFor()
  assert.equal((await current()).imageUrl, files.approved.url)
  assert.equal(await lib.getByRole('button', { name: /暂用|恢复用定稿|使用定稿中/ }).count(), 0)
  await page.bringToFront()
  await verifyEditor(await openEditor('existing-second'), 'approved', '恢复定稿后旧镜头同步')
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
  const imported = savedNodes.find(node => node.id === 'imported')
  assert.equal(imported.prompt, '[素材引用]\n@[asset:' + encodeURIComponent(files.space.url) + '] 远空（残骸），星云；')
  assert.equal(imported.meta.videoAssetBindings[0].id, fixture.sceneId)
  assert.equal(savedNodes.find(node => node.id === 'empty').result?.url, undefined)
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
