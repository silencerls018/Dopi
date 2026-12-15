import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

// Run via node tests/ux/drama-asset-library-desktop.e2e.mjs --prompt-reference-previews.
const projectId = 'drama-ui-test'
const sceneName = '夜间候车室'
const castName = '林岚·灰色雨衣'
const propName = '手机'
export async function seedPromptReferences(page) {
  const require = createRequire(import.meta.url)
  const { importDramaMasterTable } = require('../../dist-electron/shared/drama/model.js')
  const { buildDramaCardReference } = require('../../dist-electron/shared/drama/cardReference.js')
  const library = importDramaMasterTable({ meta: { title: '雨夜交票' }, roles: [], rows: [], scene_index: [],
    assets: { 人物资产: [[castName, '', '灰色雨衣造型']], 场景资产: [[sceneName, '', '夜间室内']], 道具资产: [[propName, '', '黑色手机']] } })
  const castId = library.assets.find(a => a.category === 'character').id
  const sceneId = library.assets.find(a => a.category === 'scene').id
  const propId = library.assets.find(a => a.category === 'prop').id
  const propReference = buildDramaCardReference(projectId, propId, propName)
  const castReference = buildDramaCardReference(projectId, castId, castName)
  const legacyScene = 'oxlyc-local://asset/' + projectId + '/' + sceneId
  const png = readFileSync(new URL('./fixtures/reference-a.png', import.meta.url)).toString('base64')
  return page.evaluate(async ({ projectId, library, legacyScene, castReference, castId, propReference, sceneName, propName, png }) => {
    const bridge = window.oxlycDesktop
    const saved = await bridge.dramaAssets.write(projectId, 0, { version: 1, library, generation: {}, layout: {} })
    if (!saved.ok) throw Error('Could not seed asset cards')
    const bytes = Uint8Array.from(atob(png), c => c.charCodeAt(0)).buffer
    const picture = await bridge.assets.importFile({ projectId, fileName: '车票.png', bytes, kind: 'upload', contentType: 'image/png' })
    const urls = [legacyScene, picture.data.url, castReference, propReference]
    const mention = url => '@[asset:' + encodeURIComponent(url) + ']'
    const record = await bridge.projects.read(projectId)
    record.payload.generationCanvas.nodes = [{
      id: 'prompt-references', kind: 'video', title: '雨夜交票', status: 'idle', categoryId: 'shots',
      position: { x: 180, y: 100 }, size: { width: 520, height: 220 },
      prompt: ['[素材引用]', '@[asset:' + legacyScene + '] ' + sceneName + '；',
        '凭证 ' + mention(urls[1]) + '，人物 ' + mention(castReference) + '。',
        mention(propReference) + ' ' + propName + ' ' + propName + '；', '[剧本原文]', '手机屏幕亮起。'].join('\n'),
      references: [], meta: { videoAssetBindings: [] },
    }]
    await bridge.projects.save(projectId, record)
    return { urls, castId }
  }, { projectId, library, legacyScene, castReference, castId, propReference, sceneName, propName, png })
}

export async function verifyPromptReferences({ app, page, temp, urls, castId }) {
  const node = page.locator('[data-node-id="prompt-references"]')
  const hover = page.locator('[data-asset-hover-preview]')
  const checkImage = async container => {
    const img = container.locator('img')
    await img.waitFor()
    await img.evaluate(el => el.decode())
    assert.match(await img.getAttribute('src'), /^oxlyc-local:\/\/preview\//)
    assert.ok(await img.evaluate(el => el.naturalWidth > 0 && el.naturalHeight > 0))
  }
  const check = async (selector, state) => {
    const prompt = node.locator(selector)
    const chips = prompt.locator('[data-asset-mention]')
    await chips.nth(3).waitFor()
    assert.equal(await chips.count(), 4)
    for (const [index, name] of [[0, sceneName], [2, castName], [3, propName]]) {
      const chip = chips.nth(index)
      assert.ok(await chip.evaluate(el => el.hasAttribute('data-drama-card-reference')))
      assert.equal(await chip.innerText(), '@' + name)
      assert.equal(await chip.getAttribute('aria-label'), '@' + name)
      await chip.hover()
      assert.equal(await hover.count(), 0, name + ' is a card without media')
      assert.equal(await chip.locator('img').count(), 0)
    }
    const lines = await prompt.locator('p').allTextContents()
    assert.ok(lines.includes('@' + sceneName + '；'), state + ' should display a single scene name')
    assert.ok(lines.includes('@手机；'), state + ' should display a single prop name')
    assert.ok(lines.includes('手机屏幕亮起。'), state + ' should preserve authored prose')
    const picture = chips.nth(1)
    assert.equal(await picture.getAttribute('data-drama-card-reference'), null)
    await checkImage(picture)
    await picture.hover()
    await checkImage(hover)
    assert.doesNotMatch(await prompt.innerText() + await hover.innerText(), /加载失败/)
    await node.locator('.node-inline-composer__card').screenshot({ path: path.join(temp, state + '-引用预览.png') })
  }
  await check('.prompt-document-preview', '只读')
  await node.locator('.generation-canvas-v2-node__preview').click()
  await check('.ProseMirror', '编辑')
  const popup = app.waitForEvent('window')
  await page.getByRole('button', { name: '全剧资产库', exact: true }).click()
  const library = await popup
  await library.locator('[id="drama-card-' + castId + '"] .drama-name').click()
  const details = library.locator('.drama-inspector')
  await details.getByRole('button', { name: '添加候选图', exact: true }).click()
  await details.locator('input[type=file]').setInputFiles({ name: '林岚定妆.png', mimeType: 'image/png',
    buffer: readFileSync(new URL('./fixtures/reference-b.png', import.meta.url)) })
  const choose = details.getByRole('button', { name: /选为定稿$/ })
  await choose.waitFor()
  const workingUrl = await choose.getAttribute('data-drama-preview-src')
  assert.ok(workingUrl && workingUrl !== urls[1])
  const chips = node.locator('.ProseMirror [data-asset-mention]')
  await choose.click()
  await details.getByRole('button', { name: /当前定稿$/ }).waitFor()
  // The old editor is still mounted behind the native library. It must refresh before either window closes.
  await checkImage(chips.nth(2))
  const window = await app.browserWindow(library)
  await Promise.all([library.waitForEvent('close'), window.evaluate(w => w.close())])
  const checkWorking = async selector => {
    const mentions = node.locator(selector + ' [data-asset-mention]')
    await checkImage(mentions.nth(2))
    assert.equal(await mentions.first().innerText(), '@' + sceneName)
    assert.equal(await mentions.nth(3).innerText(), '@' + propName)
    assert.notEqual(await mentions.nth(2).locator('img').getAttribute('src'), await mentions.nth(1).locator('img').getAttribute('src'))
    await mentions.nth(2).hover()
    await checkImage(hover)
    return [await mentions.nth(2).locator('img').getAttribute('src'), await hover.locator('img').getAttribute('src')]
  }
  const editingUrls = await checkWorking('.ProseMirror')
  await page.locator('.generation-canvas-v2__stage').click({ position: { x: 30, y: 80 } })
  assert.deepEqual(await checkWorking('.prompt-document-preview'), editingUrls)
  await node.locator('.node-inline-composer__card').screenshot({ path: path.join(temp, '选定图片后-引用预览.png') })
  const requests = await app.evaluate(() => globalThis.dramaPreviewRequests || [])
  assert.deepEqual(requests.filter(r => r.url === urls[0] || r.url === urls[2] || r.url === urls[3]), [])
  for (const url of [workingUrl, urls[1]]) for (const profile of ['thumbnail', 'canvas']) {
    assert.ok(requests.some(r => r.url === url && r.profile === profile), 'Missing real ' + profile + ' preview')
  }
  const expected = await page.evaluate(({ projectId, url }) => window.oxlycDesktop.previewCache.lookup(
    ['thumbnail', 'canvas'].map(profile => ({ projectId, url, kind: 'image', profile }))), { projectId, url: workingUrl })
  assert.deepEqual(editingUrls, expected.map(result => result.url))
  console.log('PASS: pending cards and real images in both modes; selecting the uploaded working image updates the existing prompt and its hover. Evidence:', temp)
}
