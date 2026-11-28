import assert from 'node:assert/strict'
import path from 'node:path'

const projectId = 'drama-ui-test'
const jerseyName = '海军蓝 17 号球衣'

/** A real canvas result backed by a project-owned image. Only the provider response is stubbed. */
export async function seedOutfitCanvas(page) {
  await page.evaluate(async ({ projectId, jerseyName }) => {
    const canvas = document.createElement('canvas')
    canvas.width = 270
    canvas.height = 300
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#eae6df'
    ctx.fillRect(0, 0, 270, 300)
    const jersey = new Path2D('M88 46 L116 38 Q135 56 154 38 L182 46 L237 83 L212 142 L184 132 L188 260 Q135 273 82 260 L86 132 L58 142 L33 83 Z')
    const fill = ctx.createLinearGradient(48, 70, 222, 180)
    fill.addColorStop(0, '#213445')
    fill.addColorStop(.52, '#425969')
    fill.addColorStop(1, '#1b3040')
    ctx.fillStyle = fill
    ctx.fill(jersey)
    ctx.save()
    ctx.clip(jersey)
    ctx.fillStyle = '#eee7d8'
    ctx.fillRect(35, 117, 192, 4)
    ctx.fillRect(35, 124, 192, 7)
    ctx.fillRect(35, 244, 192, 7)
    ctx.fillStyle = '#d5b37d'
    ctx.fillRect(35, 132, 192, 3)
    ctx.fillRect(35, 253, 192, 2)
    ctx.font = 'bold 58px Arial'
    ctx.textAlign = 'center'
    ctx.fillStyle = '#eee7d8'
    ctx.fillText('17', 136, 206)
    ctx.restore()
    const buffer = await (await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))).arrayBuffer()
    const bridge = window.oxlycDesktop
    const picture = await bridge.dramaAssets.image(projectId, jerseyName + '.png', buffer)
    // Old task receipts sometimes retain the provider URL without a separate result.url.
    ctx.fillStyle = '#d5b37d'
    ctx.fillRect(100, 230, 65, 3)
    const olderBytes = await (await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))).arrayBuffer()
    const older = await bridge.dramaAssets.image(projectId, '客场球衣.png', olderBytes)
    const record = await bridge.projects.read(projectId)
    record.payload.generationCanvas.nodes = [
      { id: 'wardrobe-jersey-node', kind: 'image', title: jerseyName, status: 'success', position: { x: 80, y: 120 },
        result: { id: 'jersey-render', type: 'image', url: picture.url, createdAt: Date.now(), model: 'fixture' } },
      { id: 'wardrobe-empty-node', kind: 'image', title: '未出图球衣', position: { x: 480, y: 120 } },
      { id: 'older-jersey', kind: 'image', title: '客场球衣', position: { x: 820, y: 120 }, status: 'success',
        result: { id: 'provider-receipt', type: 'image', providerUrl: older.url, createdAt: Date.now() - 500, model: 'fixture' } },
    ]
    await bridge.projects.save(projectId, record)
    await bridge.modelCatalog.upsertModel({ kind: 'image', vendorKey: 'drama-fixture-a', modelKey: 'z-image', labelZh: '单参考图片模型',
      enabled: true, meta: { archetypeId: 'libtv-z-image' } })
  }, { projectId, jerseyName })
}

export async function verifyOutfitReferences({ app, page, lib, exampleJson, root, temp }) {
  await page.setViewportSize({ width: 1440, height: 970 })
  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'light'
    document.documentElement.dataset.oxlycColorScheme = 'light'
    document.documentElement.setAttribute('data-mantine-color-scheme', 'light')
    document.documentElement.style.colorScheme = 'light'
  })
  await page.locator('[data-node-id="wardrobe-jersey-node"]').waitFor()
  await page.getByRole('button', { name: '全剧资产库', exact: true }).click()
  await lib.getByRole('button', { name: '导入已有工作稿', exact: true }).click()
  await lib.locator('.drama-file input').setInputFiles(exampleJson)
  await lib.getByRole('button', { name: '铺入资产库', exact: true }).click()
  const open = async name => {
    await lib.getByRole('searchbox', { name: '搜索资产', exact: true }).fill(name)
    await lib.getByRole('button', { name: '查看 ' + name, exact: true }).click()
  }
  await open('林岚01')
  await lib.getByRole('button', { name: '添加候选图', exact: true }).click()
  await lib.getByLabel('上传本地文件', { exact: true }).setInputFiles(path.join(root, 'resources/onboarding-demo/kid.jpg'))
  await lib.locator('.inspector-history button[aria-pressed]').first().click()
  const original = lib.locator('.inspector-selected')
  await original.waitFor()
  const identity = await original.getAttribute('src')
  await lib.getByRole('button', { name: '关闭资产详情' }).click()
  await open('林岚04')
  await lib.getByRole('button', { name: '生成图片', exact: true }).click()
  const plan = lib.getByRole('region', { name: '批量出图计划', exact: true })
  const card = plan.getByRole('group', { name: '角色原型 · 林岚04', exact: true })
  assert.equal(await card.getByRole('img', { name: /当前原型图/ }).getAttribute('src'), identity)
  const outfit = plan.getByRole('group', { name: '服装参考图 · 林岚04', exact: true })
  const selected = outfit.getByRole('img', { name: /当前服装参考图/ })
  const notes = card.getByRole('textbox', { name: /^本次(?:生图提示词|服装要求) · 林岚04$/u })
  const picker = plan.getByRole('listbox', { name: '选择服装参考图' })
  const previewButton = plan.getByRole('button', { name: '预览提示词', exact: true })
  const directButton = plan.getByRole('button', { name: '直接换装', exact: true })
  const requests = () => app.evaluate(() => globalThis.dramaTurnaroundFixture.requests)
  await app.evaluate((_, url) => { globalThis.dramaTurnaroundFixture = { urls: [url], requests: [] } }, identity)

  await outfit.getByLabel('上传服装参考图 · 林岚04', { exact: true }).setInputFiles(path.join(root, 'resources/onboarding-demo/shot-1.jpg'))
  await selected.waitFor()
  const uploaded = await selected.getAttribute('src')
  assert.notEqual(uploaded, identity)
  await outfit.getByRole('button', { name: '移除服装图', exact: true }).click()
  await selected.waitFor({ state: 'hidden' })
  await notes.fill('@')
  await picker.waitFor()
  assert.equal(await picker.getByRole('option', { name: '未出图球衣', exact: true }).count(), 0)
  await picker.getByRole('option', { name: '客场球衣', exact: true }).waitFor()
  await notes.pressSequentially('17')
  const option = picker.getByRole('option', { name: jerseyName, exact: true })
  await option.waitFor()
  await page.screenshot({ path: path.join(temp, 'outfit-node-picker.png') })
  await option.click()
  await selected.waitFor()
  assert.ok((await notes.inputValue()).indexOf('@17') < 0, 'mention search must not leak into the submitted directions')
  await notes.fill('')
  await selected.evaluate(img => img.decode())
  const garment = await selected.getAttribute('src')
  assert.match(await notes.getAttribute('placeholder'), /留空/u)
  assert.notEqual(garment, uploaded)
  assert.notEqual(garment, identity)
  const chooseModel = async name => {
    await plan.locator('.node-inline-composer__model').click()
    await lib.locator('.drama-parameter-popovers').getByRole('option', { name }).click()
  }
  await chooseModel(/单参考图片模型/)
  assert.ok(await previewButton.isDisabled(), 'a one-reference model must not submit a two-image outfit edit')
  assert.ok(await directButton.isDisabled())
  await chooseModel(/参数验收 Lib Image/)
  await plan.getByRole('radio', { name: '直接使用资产卡现有提示词', exact: true }).click()
  assert.deepEqual(await requests(), [])
  assert.ok(await directButton.isEnabled())
  await plan.locator('.drama-batch-body').evaluate(el => { el.scrollTop = 0 })
  await plan.screenshot({ path: path.join(temp, 'outfit-selected.png') })
  await card.screenshot({ path: path.join(temp, 'outfit-card.png') })
  await previewButton.click()
  const review = lib.getByRole('region', { name: '确认生图提示词', exact: true })
  await review.waitFor()
  assert.ok(await review.getByText('图1 · 角色原型', { exact: true }).isVisible())
  assert.ok(await review.getByText('图2 · 服装参考', { exact: true }).isVisible())
  assert.equal(await review.getByRole('img', { name: /当前原型图/ }).getAttribute('src'), identity)
  assert.equal(await review.getByRole('img', { name: /当前服装参考图/ }).getAttribute('src'), garment)
  const prompt = await review.getByLabel('成品提示词', { exact: true }).inputValue()
  assert.match(prompt, /图\s*1[^。；\n]*(?:身份|人物|角色)/u)
  assert.match(prompt, /图\s*2[^。；\n]*(?:服装|衣服|穿着)/u)
  assert.deepEqual(await requests(), [])
  await review.screenshot({ path: path.join(temp, 'outfit-review.png') })
  await review.getByRole('button', { name: '确认生成 1 项', exact: true }).click()
  await page.waitForFunction(() => document.querySelector('.drama-notice')?.textContent?.includes('本批已出图 1 项'))
  const [request, ...rest] = await requests()
  assert.equal(rest.length, 0)
  assert.equal(request.kind, 'image_edit')
  assert.deepEqual(request.extras.referenceImages, [identity, garment])
  assert.equal(request.prompt, prompt)
  const closeInspector = lib.getByRole('button', { name: '关闭资产详情' })
  if (await closeInspector.isVisible()) await closeInspector.click()
  await open('林岚01')
  await lib.getByRole('button', { name: '再生成候选图', exact: true }).click()
  await plan.getByRole('button', { name: '用作原型 · 林岚01', exact: true }).click()
  await plan.getByLabel('上传服装参考图 · 林岚01', { exact: true }).setInputFiles(path.join(root, 'resources/onboarding-demo/shot-1.jpg'))
  const directGarment = await plan.getByRole('img', { name: /当前服装参考图/ }).getAttribute('src')
  assert.equal(await plan.getByRole('textbox', { name: '本次服装要求 · 林岚01', exact: true }).inputValue(), '')
  await plan.getByRole('radio', { name: 'cinematic-director', exact: true }).click()
  await chooseModel(/参数验收 Lib Image/)
  await app.evaluate((_, url) => { globalThis.dramaTurnaroundFixture = { urls: [url], requests: [], requestKinds: [] } }, identity)
  await directButton.click()
  await page.waitForFunction(() => {
    const message = document.querySelector('.drama-notice')?.textContent || ''
    return message.includes('林岚01') && message.includes('本批已出图 1 项')
  })
  assert.equal(await review.count(), 0)
  const direct = await app.evaluate(() => globalThis.dramaTurnaroundFixture)
  assert.deepEqual(direct.requestKinds, ['image_edit'])
  assert.deepEqual(direct.requests[0].extras.referenceImages, [identity, directGarment])
  assert.equal(direct.requests[0].prompt, prompt)
  console.log('Verified outfit preview and one-click two-image editing with an empty note and no writer request.', temp)
}
