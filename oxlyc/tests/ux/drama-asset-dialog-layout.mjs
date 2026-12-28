import assert from 'node:assert/strict'

export async function verifyAssetDialogLayout(app, page, exampleJson) {
  async function openLibrary() {
    const opening = app.waitForEvent('window')
    await page.getByRole('button', { name: '全剧资产库', exact: true }).click()
    return await opening
  }
  let child = await openLibrary()
  const btn = (parent, name) => parent.getByRole('button', { name, exact: typeof name === 'string' })
  let lib = child.getByRole('dialog', { name: '全剧资产库' })
  await btn(lib, '导入已有工作稿').click()
  await lib.locator('.drama-file input').setInputFiles(exampleJson)
  await btn(lib, '铺入资产库').click()
  await btn(lib, '批量制作').waitFor()
  await child.close()
  const id = await page.evaluate(async () => {
    const project = 'drama-ui-test', api = window.oxlycDesktop.dramaAssets
    const { document: doc, revision } = await api.read(project)
    const asset = doc.library.assets.find(a => !a.archived && a.category === 'scene')
    asset.prompt = '中景，夜晚的候车室。'.repeat(95)
    asset.name += ' · 深夜列车停靠时的候车室与售票窗口'
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 8
    const image = await api.image(project, '布局验收.png', canvas.toDataURL())
    const saved = await api.write(project, revision, { ...doc,
      generation: { ...doc.generation, [asset.id]: { status: 'review', history: [image] } } })
    if (!saved.ok) throw Error('Could not seed local review fixture')
    return asset.id
  })
  child = await openLibrary()
  lib = child.getByRole('dialog', { name: '全剧资产库' })
  const selection = lib.getByRole('region', { name: '批量制作' })
  const selectProject = async () => {
    await btn(lib, '批量制作').click()
    await lib.locator('.drama-category-filters [data-category="all"]').click()
    await btn(selection, '全选筛选结果').click()
    await btn(selection, /^生成全剧缺失素材/).waitFor()
  }
  const win = await app.browserWindow(child)
  const failures = []
  for (const [width, height, zoom] of [[1280, 760, 1], [1024, 640, 1.25], [800, 560, 1.5]]) {
    await win.evaluate((w, size) => { w.setContentSize(size[0], size[1]); w.webContents.setZoomFactor(size[2]) }, [width, height, zoom])
    await child.waitForFunction(([w, h, z]) => Math.abs(innerWidth - w / z) <= 2 && Math.abs(innerHeight - h / z) <= 2, [width, height, zoom])
    async function check(label, ...targets) {
      for (const target of targets) {
        await target.scrollIntoViewIfNeeded()
        const result = await target.evaluate(el => {
          const d = el.ownerDocument, w = d.defaultView, rect = el.getBoundingClientRect()
          const range = d.createRange()
          const walker = d.createTreeWalker(el, NodeFilter.SHOW_TEXT)
          const visible = []
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            if (!node.textContent.trim()) continue
            range.selectNodeContents(node)
            visible.push(...[...range.getClientRects()].filter(r => r.width && r.height))
          }
          const hit = d.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
          return { text: el.innerText.slice(0, 36), height: Math.round(rect.height),
            inView: rect.left >= -1 && rect.right <= w.innerWidth + 1 && rect.top >= -1 && rect.bottom <= w.innerHeight + 1,
            reachable: !!hit && el.contains(hit), fits: visible.every(r => r.top >= rect.top - 1 && r.bottom <= rect.bottom + 1) }
        })
        if (!result.inView || !result.reachable || !result.fits || result.height < 24) {
          const issue = { label, viewport: [width, height], zoom, ...result }
          failures.push(issue)
          console.warn('Clipped control', issue)
        }
      }
    }
    await lib.locator('.drama-management summary').click()
    await btn(lib, '项目写词设置').click()
    const settings = lib.getByRole('region', { name: '项目写词设置' })
    await check('项目写词', btn(settings, '保存项目默认'), btn(settings, '关闭'))
    await btn(settings, '关闭').click()
    await selectProject()
    await check('批量制作', btn(selection, '批量写词'), btn(selection, '集中定稿'), btn(selection, '退出批量'))
    await btn(selection, '批量写词').click()
    const rewrite = lib.getByRole('region', { name: '批量写提示词' })
    await rewrite.locator('.studio-picker-row').waitFor()
    assert.equal(await btn(rewrite, /清空|全选/).count(), 0)
    await check('批量写词', btn(rewrite, /开始写词/), btn(rewrite, '返回选择'))
    await btn(rewrite, '返回选择').click()

    await btn(selection, '集中定稿').click()
    const review = lib.getByRole('region', { name: '集中挑选定稿图' })
    await check('选图', btn(review, '保存选图'), btn(review, /保存并预览/), btn(review, '关闭'))
    const version = review.locator('.drama-choice-writing').first()
    await version.locator('summary').first().click()
    await btn(version, '编辑提示词').click()
    const editor = child.locator('dialog.drama-version-editor[open]')
    await editor.locator('textarea').first().fill('只在隔离测试预览中编辑。'.repeat(120))
    await check('版本提示词编辑', btn(editor, '保存提示词'), btn(editor, '取消'))
    await btn(editor, '取消').click()
    await btn(review, '关闭').click()
    await btn(selection, '退出批量').click()
    await lib.locator(`.drama-card[id="drama-card-${id}"] .drama-name`).press('Enter')
    const studio = lib.locator('.drama-studio-gallery')
    await check('档案图片', btn(studio, '从项目素材选择'), btn(studio, '上传本地文件'), btn(studio, '高级生成'))
    await btn(lib, '管理资产').click()
    const inspector = lib.getByRole('complementary', { name: '资产详情' })
    await check('资产详情', btn(inspector, '关闭资产详情'), inspector.getByLabel('资产名称'))
    assert.equal(await btn(inspector, '添加候选图').count(), 0)
    await btn(inspector, '关闭资产详情').click()
    await btn(studio, '从项目素材选择').click()
    const gallery = lib.getByRole('region', { name: '选择候选图' })
    await check('图库', btn(gallery, '返回资产详情'))
    await btn(gallery, '返回资产详情').click()
    await btn(studio, '高级生成').click()
    const batch = lib.locator('.drama-batch-sheet')
    const conflict = child.locator('.drama-preview-conflict[open]')
    await batch.waitFor()
    assert.equal(await conflict.count(), 0, 'Opening an asset must not require discarding another preview')
    await check('资产出图', btn(batch, '关闭'), btn(batch, /用当前提示词生成图片|预览提示词|写词并预览 · \d+ 项/).last())
    const model = batch.locator('.node-inline-composer__model')
    await model.click()
    const list = lib.getByRole('listbox')
    await check('图片模型', list.getByRole('option').last())
    await model.click()
    await batch.locator('[data-inline-output="count"]').click()
    const params = lib.locator('[data-generation-parameter-panel]')
    await check('模型参数', params.getByRole('button').last())
    await child.keyboard.press('Escape')
    await params.waitFor({ state: 'hidden' })
    await btn(batch, '关闭').click()
    if (await inspector.isVisible()) await btn(inspector, '关闭资产详情').click()
    await selectProject()
    await btn(selection, /^生成全剧缺失素材/).click()
    if (zoom !== 1) {
      // Inspecting a single asset no longer discards the project review from the previous pass.
      await check('继续已有清单', btn(batch, '返回调整'))
      await btn(batch, '返回调整').click()
    }
    await check('全剧批量', btn(batch, '核对生成清单'), btn(batch, '关闭'))
    await btn(batch, '核对生成清单').click()
    await check('生成清单', batch.locator('footer button').last(), batch.locator('footer button').first())
    await btn(batch, /关闭/).last().click()
    await btn(selection, '退出批量').click()
    console.log(`Checked asset dialogs at ${width}×${height}, ${zoom * 100}%.`)
  }
  assert.deepEqual(failures, [])
}
