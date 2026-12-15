import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { captureVideoRequest, checkImage, openDramaCard, openVideoEditor, setFinal } from './drama-video-card-switch.mjs'

const project = 'drama-ui-test'
const cardName = '宴会厅洗手间'
const description = '　场景总图。镜面有一道反光，仅供空间与光照参考。'

export async function seedSceneAnchor(page) {
  const require = createRequire(import.meta.url)
  const { importDramaMasterTable } = require('../../dist-electron/shared/drama/model.js')
  const library = importDramaMasterTable({ meta: { title: '图五跟随场景定稿' }, roles: [], rows: [], scene_index: [],
    assets: { 人物资产: [], 场景资产: [[cardName + '（夜）', '', '洗手间室内']], 道具资产: [] } })
  return page.evaluate(async ({ project, library, cardName, description }) => {
    const api = window.oxlycDesktop
    localStorage.setItem('oxlyc:canvas:automatic-references', 'true')
    const card = library.assets[0]
    Object.assign(card, { name: cardName, sourceName: cardName, subject: cardName })
    const colors = { actorA: '#db9a20', actorB: '#854cbd', actorC: '#e55994', hall: '#46b1b8', stale: '#de3430', final: '#2462bd', revised: '#1ab744' }
    const pictures = {}
    const image = document.createElement('canvas')
    image.width = image.height = 96
    for (const [key, color] of Object.entries(colors)) {
      const ctx = image.getContext('2d')
      ctx.fillStyle = color
      ctx.fillRect(0, 0, 96, 96)
      pictures[key] = await api.dramaAssets.image(project, key + '.png', image.toDataURL())
    }
    const res = await api.dramaAssets.write(project, 0, { version: 1, library, generation: {
      [card.id]: { status: 'ready', selected: pictures.final, history: [pictures.final, pictures.revised] },
    }, layout: {} })
    if (!res.ok) throw Error('Unable to seed the isolated scene card')
    const existing = ['actorA', 'actorB', 'actorC', 'hall']
    const labels = ['礼服甲', '礼服乙', '礼服丙', '宴会大厅']
    const mention = url => '@[asset:' + encodeURIComponent(url) + ']'
    const stored = pictures.stale.url
    const versionId = card.id + ':image:' + encodeURIComponent(pictures.stale.mediaKey)
    function graph(canvasId, state) {
      const saved = state === 'saved'
      const manual = state === 'manual'
      const oldId = 'published-source-' + canvasId
      const source = (id, title, url, index) => ({ id, title, kind: 'asset', categoryId: 'shots', status: 'success',
        position: { x: 1500 + index * 550, y: 600 }, size: { width: 250, height: 180 }, result: { id: 'media-' + id, type: 'image', url, createdAt: 0 }, history: [] })
      const fixed = existing.map((key, i) => source(canvasId + '-' + key, labels[i], pictures[key].url, i))
      const old = source(oldId, cardName, stored, 4)
      old.result.id = 'drama-video:' + card.id
      old.meta = { dramaAssetId: card.id, dramaDisplayName: cardName, assetType: 'scene', dramaImageVersionId: versionId, assetId: card.id, referenceTag: '@' + cardName,
        referenceAliases: [card.canonicalName], imageWidth: 96, imageHeight: 96 }
      const lines = fixed.map((n, i) => mention(n.result.url) + labels[i] + '；')
      const video = { id: saved ? 'stored-shot' : manual ? 'manual-shot' : 'typed-shot', title: '场景参考锚定', kind: 'video', categoryId: 'shots', status: 'idle',
        position: { x: 40, y: 40 }, size: { width: 400, height: 210 },
        prompt: ['[参考图锚定]', (saved || manual ? mention(manual ? pictures.final.url : stored) + cardName : '') + description, ...lines, '[镜头运动]', '镜头平视。'].join('\n'),
        meta: { modelKey: 'seedance-2.5', vendor: 'sixhome', modelVendor: 'sixhome', archetype: { id: 'sixhome-video', modeId: 'reference' },
          inlineComposerWidth: 540, magicReferenceBindings: fixed.map(n => ({ url: n.result.url, name: n.title, canvasId, nodeId: n.id, addedName: true, ordinal: 0 })) } }
      const edge = (src, target, order) => ({ id: src.id + '-' + target, source: src.id, target, order, mode: 'character_ref' })
      const edges = fixed.map((n, i) => edge(n, video.id, i))
      const nodes = [video, ...fixed, old]
      const magic = { url: stored, name: cardName, canvasId, nodeId: old.id, addedName: true, ordinal: 0 }
      if (saved || manual) video.meta.magicReferenceBindings.push(magic)
      if (manual) video.meta.referenceImageUrls = [pictures.final.url]
      if (saved) {
        edges.push(edge(old, video.id, 4))
        const pin = { ...video, id: 'pinned-shot', title: '手动锁定旧版本的镜头', position: { x: 650, y: 45 }, meta: { ...video.meta,
          magicReferenceBindings: [...video.meta.magicReferenceBindings.slice(0, 4), { ...magic, referencePolicy: 'pinned' }],
          videoAssetBindings: [{ id: versionId, name: cardName, tag: cardName, canvasId, nodeId: old.id, imageUrl: stored, referencePolicy: 'pinned' }] } }
        nodes.push(pin)
        edges.push(...fixed.map((n, i) => edge(n, pin.id, i)), edge(old, pin.id, 4))
      }
      return { nodes, edges, groups: [], selectedNodeIds: [] }
    }
    const canvases = ['typed', 'saved', 'manual'].map((state, i) => {
      const id = 'scene-' + i
      return { id, name: ['输入图五', '已有图五', '手动换图'][i], createdAt: 1, updatedAt: 1, snapshot: graph(id, state) }
    })
    const record = await api.projects.read(project)
    record.payload = { ...record.payload, generationCanvas: canvases[0].snapshot, activeGenerationCanvasId: canvases[0].id, generationCanvases: canvases }
    await api.projects.save(project, record)
    return { urls: Object.fromEntries(Object.entries(pictures).map(([key, value]) => [key, value.url])), existing, colors, cardId: card.id }
  }, { project, library, cardName, description })
}

export async function verifySceneAnchor(app, page, fixture, pageErrors) {
  const { existing, colors, urls } = fixture
  const failures = []
  async function checkEditor(node, expected, phase) {
    const chips = node.locator('.ProseMirror [data-asset-mention]')
    const tiles = node.locator('.node-prompt-reference-rail [data-asset-reference-tile] img')
    await chips.nth(4).waitFor()
    await tiles.nth(4).waitFor()
    assert.equal(await chips.count(), 5, phase)
    assert.equal(await tiles.count(), 5, phase)
    const labels = (await chips.allInnerTexts()).map(name => name.trim())
    assert.deepEqual(labels, ['图5', '图1', '图2', '图3', '图4'], phase + ' / scene is written first but occupies slot five')
    const firstAnchor = await node.locator('.ProseMirror p').nth(1).textContent()
    assert.equal(firstAnchor?.replace(/^图5[ \t]*/u, ''), cardName + description, phase + ' / authored title and description')
    await checkImage(app, chips.first().locator('img'), colors[expected], phase + ' / first line image', failures)
    const keys = [...existing, expected]
    const previews = await page.evaluate(async ({ project, files }) => {
      const entries = await window.oxlycDesktop.previewCache.lookup(files.map(url => ({ projectId: project, url, kind: 'image', profile: 'thumbnail' })))
      return entries.map(entry => entry?.url)
    }, { project, files: keys.map(key => urls[key]) })
    const loaded = await tiles.evaluateAll(async images => {
      await Promise.all(images.map(img => img.decode()))
      return images.map(img => img.currentSrc)
    })
    for (const [i, key] of keys.entries()) {
      if (loaded[i] !== previews[i] && loaded[i] !== urls[key]) failures.push(phase + ' / slot ' + (i + 1) + ' is not showing ' + key)
    }
  }
  async function sendOffline(node, expected, phase) {
    const request = await captureVideoRequest(app, node)
    const keys = list => list?.map(url => Object.keys(urls).find(key => urls[key] === url) || 'unknown')
    for (const [label, list] of [['referenceImages', request.extras.referenceImages], ['reference_image_urls', request.extras.archetypeInput.reference_image_urls]]) {
      const actual = keys(list)
      if (JSON.stringify(actual) !== JSON.stringify([...existing, expected])) failures.push(phase + ' / ' + label + ': ' + JSON.stringify(actual))
    }
    assert.match(request.prompt, /\[参考图锚定\]\s*@图5/u)
    assert.equal(request.prompt.split(/\r?\n/u)[1].replace(/^@图5[ \t]*/u, ''), cardName + description, phase + ' / submitted title and description')
    assert.deepEqual([...request.prompt.matchAll(/@图(\d+)/gu)].map(match => match[1]), ['5', '1', '2', '3', '4'])
  }
  const typed = await openVideoEditor(page, 'typed-shot')
  const line = typed.locator('.ProseMirror p').filter({ hasText: description.trim() })
  await line.click()
  await page.keyboard.press('Home')
  await page.keyboard.insertText('@' + cardName)
  await page.keyboard.press('Escape')
  await checkEditor(typed, 'final', '输入裸卡名')
  await sendOffline(typed, 'final', '输入裸卡名')
  await page.locator('.canvas-scene-switcher__trigger').hover()
  await page.getByRole('menuitem', { name: '已有图五' }).click()
  let stored = await openVideoEditor(page, 'stored-shot')
  await checkEditor(stored, 'final', '已保存旧关联')
  await setFinal(await openDramaCard(app, page, pageErrors, cardName), urls.revised)
  stored = await openVideoEditor(page, 'stored-shot')
  await checkEditor(stored, 'revised', '切换定稿')
  await sendOffline(stored, 'revised', '切换定稿')
  await page.reload()
  await page.locator('.generation-canvas-v2__stage').waitFor()
  stored = await openVideoEditor(page, 'stored-shot')
  await checkEditor(stored, 'revised', '重开')
  const pinned = await openVideoEditor(page, 'pinned-shot')
  await checkEditor(pinned, 'stale', '手动固定版本')
  await sendOffline(pinned, 'stale', '手动固定版本')
  // The user disconnected the fifth edge and attached a file directly. An obsolete magic binding remains in the saved shot.
  await page.locator('.canvas-scene-switcher__trigger').hover()
  await page.getByRole('menuitem', { name: '手动换图' }).click()
  const manual = await openVideoEditor(page, 'manual-shot')
  await checkEditor(manual, 'final', '已断开旧线并手动指定新文件')
  await sendOffline(manual, 'final', '已断开旧线并手动指定新文件')
  assert.equal(await app.evaluate(() => globalThis.videoCardRuns.length), 4)
  assert.deepEqual(failures, [])
  console.log('PASS: real scene @name entry and saved legacy links keep slot 5 in the editor and offline video input across finalization and reload; pinned scene and four other references preserved.')
}
