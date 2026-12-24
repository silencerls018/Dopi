import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// Check the actual hit surface after scrolling, including clipping by intermediate panels.
async function reachable(locator) {
  await locator.scrollIntoViewIfNeeded()
  const geometry = await locator.evaluate(el => {
    const r = el.getBoundingClientRect()
    const doc = el.ownerDocument
    const { innerWidth, innerHeight } = doc.defaultView
    const hit = doc.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    const content = doc.createRange()
    content.selectNodeContents(el)
    const text = content.getBoundingClientRect()
    return { label: el.textContent.trim().slice(0, 40), height: r.height,
      viewport: [innerWidth, innerHeight], rect: [r.left, r.top, r.right, r.bottom],
      fits: r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1,
      labelFits: !text.height || (text.top >= r.top - 1 && text.bottom <= r.bottom + 1 &&
        text.left >= r.left - 1 && text.right <= r.right + 1),
      hit: !!hit && el.contains(hit), hitClass: hit?.className,
      parent: [el.parentElement.className, el.parentElement.clientHeight, el.parentElement.scrollHeight] }
  })
  assert.ok(geometry.fits && geometry.hit && geometry.height >= 18 && geometry.labelFits, JSON.stringify(geometry))
}

async function fitsWidth(locator) {
  const bounds = await locator.evaluate(el => [el.clientWidth, el.scrollWidth, el.clientHeight, el.className])
  assert.ok(bounds[1] <= bounds[0] + 1 && bounds[2] >= 40, JSON.stringify(bounds))
}

async function wheelToEnd(page, body) {
  await fitsWidth(body)
  const max = await body.evaluate(el => el.scrollHeight - el.clientHeight)
  if (max < 2) return
  await body.hover()
  await page.mouse.wheel(0, (max + 100) * 2)
  await body.evaluate(el => new Promise((resolve, reject) => {
    const end = performance.now() + 2500
    function check() {
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 2) resolve()
      else if (performance.now() >= end) reject(Error('Wheel did not reach end of ' + el.className + ': ' + [el.scrollTop, el.clientHeight, el.scrollHeight]))
      else requestAnimationFrame(check)
    }
    check()
  }))
}

export async function verifyLibrarySectionsLayout(app, page, exampleJson, errors) {
  const projectId = 'drama-ui-test'
  await page.evaluate(async id => {
    const record = await window.oxlycDesktop.projects.read(id)
    record.payload.workbenchDocument.contentJson = { type: 'doc', content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'SC01 验收车站 夜 内' }] },
      { type: 'paragraph', content: [{ type: 'text', text: '一列火车经过站台。' }] },
    ] }
    await window.oxlycDesktop.projects.save(id, record)
  }, projectId)
  await app.evaluate(async (_electron, id) => {
    for (let i = 1; i <= 5; i++) await globalThis.seedProjectDramaTask(id, {
      action: 'start', mode: 'full', rules: '第' + i + '版核对规则',
    })
  }, projectId)
  const opened = app.waitForEvent('window')
  await page.getByRole('button', { name: '全剧资产库', exact: true }).click()
  const child = await opened
  child.setDefaultTimeout(8000)
  child.on('pageerror', error => errors.push(error.message))
  const host = await app.browserWindow(child)
  const lib = child.getByRole('dialog', { name: '全剧资产库' })
  const button = (name, scope = lib) => scope.getByRole('button', { name, exact: true })
  async function switchLibraryTheme(scheme) {
    const current = await page.evaluate(() => document.documentElement.dataset.mantineColorScheme)
    if (current !== scheme) await button(scheme === 'light' ? '切换到浅色模式' : '切换到深色模式', page).click()
    await child.waitForFunction(expected => {
      const dialog = document.querySelector('dialog.drama-workspace')
      return dialog && getComputedStyle(dialog).colorScheme === expected
    }, scheme)
    return lib.evaluate(el => getComputedStyle(el).backgroundColor)
  }
  const click = async (name, scope = lib) => {
    const target = button(name, scope)
    await reachable(target)
    await target.click()
  }
  const menu = async name => {
    const management = lib.locator('.drama-management')
    await management.locator('summary').click()
    await reachable(button('备份资产库', management))
    await click(name, management)
  }
  const productionTool = async name => {
    const tools = lib.locator('details.drama-production-tools')
    const trigger = tools.locator(':scope > summary')
    await reachable(trigger)
    await trigger.click()
    await click(name, tools)
    assert.equal(await tools.getAttribute('open'), null)
  }
  const sizes = [[1280, 760, 1], [1024, 640, 1.25], [800, 560, 1.5], [640, 480, 1.5]]
  async function resize(width, height, zoom) {
    const size = await host.evaluate((win, { width, height, zoom }) => {
      if (win.isMaximized()) win.unmaximize()
      win.setContentSize(width, height)
      win.webContents.setZoomFactor(zoom)
      return win.getContentSize()
    }, { width, height, zoom })
    await child.waitForFunction(({ size, zoom }) =>
      Math.abs(innerWidth - size[0] / zoom) < 2 && Math.abs(innerHeight - size[1] / zoom) < 2, { size, zoom })
    console.log('Native library window:', size, zoom)
  }
  const light = await switchLibraryTheme('light')
  const dark = await switchLibraryTheme('dark')
  assert.notEqual(light, dark, 'Library background follows the workbench theme')
  await reachable(button('分析剧本'))
  await click('导入已有工作稿')
  const imported = lib.getByRole('region', { name: '导入已有工作稿' })
  const sample = JSON.parse(readFileSync(exampleJson, 'utf8'))
  const propName = sample.assets['道具资产'][0][0]
  const props = sample.asset_versions['道具资产'] ??= {}
  props[propName] = { ...props[propName], production: { status: 'independent', reason: '特写道具需独立制作。' } }
  sample.meta.title = '末班车_' + 'night-train-storyboard'.repeat(3)
  await imported.locator('input[type=file]').setInputFiles({ name: '总表.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(sample)) })
  await imported.locator('summary').filter({ hasText: '查看资产、出场与原文依据' }).click()
  for (const size of sizes) {
    await resize(...size)
    await wheelToEnd(child, imported)
    await reachable(button('铺入资产库', imported))
    await reachable(button('重选来源', imported))
    await imported.getByLabel('核对场次').selectOption({ index: 1 })
  }
  await click('铺入资产库', imported)
  await click('关闭提示')
  for (const size of sizes) {
    await resize(...size)
    await click('资产列表')
    if (size[0] === 1280) {
      const progress = lib.getByRole('progressbar', { name: '全剧选图进度' })
      assert.equal(await progress.evaluate(el => el.value), 0)
      assert.ok(await progress.evaluate(el => el.max > 0))
    }
    const tasks = lib.getByRole('navigation', {name: '对话分析任务'})
    assert.equal(await tasks.count(), 0)
    await click('分析任务')
    await tasks.getByRole('group').nth(4).waitFor()
    await tasks.getByRole('group').last().getByRole('button').first().click()
    const review = lib.getByRole('region', {name: '对话分析结果'})
    await reachable(button('在画布助手继续', review))
    await click('返回资产库', review)
    const categories = lib.getByRole('group', { name: '资产分类' })
    for (const key of ['character', 'scene', 'prop', 'all']) {
      const filter = categories.locator('button[data-category="' + key + '"]')
      await reachable(filter)
      await filter.click()
      assert.equal(await filter.getAttribute('aria-pressed'), 'true')
    }
    await wheelToEnd(child, lib.locator('.drama-asset-list'))
    await menu('整理资产身份')
    const identity = lib.getByRole('region', { name: '整理资产身份' })
    await click('按片段拆分', identity)
    await fitsWidth(identity)
    await identity.getByLabel('新版本名').fill('验收版本')
    await reachable(identity.getByRole('button', { name: /拆分|创建/ }).last())
    await click('关闭', identity)

    await productionTool('补漏')
    const supplement = lib.getByRole('region', { name: '资产补漏' })
    await click('复核本场', supplement)
    await supplement.getByLabel('本场剧本原文').fill('窗外是一座车站。')
    await reachable(button('开始复核', supplement))
    await fitsWidth(supplement)
    await click('关闭', supplement)

    await productionTool('道具制作取舍')
    const propSheet = lib.locator('.drama-sheet').filter({ has: child.getByRole('heading', { name: '道具制作取舍' }) })
    const resolved = propSheet.locator('summary').filter({ hasText: '查看已分类道具' })
    if (await resolved.count()) await resolved.click()
    await fitsWidth(propSheet)
    await reachable(propSheet.getByRole('button', { name: '单独做道具' }).last())
    await click('关闭', propSheet)

    await click('分析剧本')
    const script = lib.getByRole('region', { name: '用全场次总表拆剧本' })
    await script.getByRole('textbox', { name: '剧本原文' }).fill('场一。雨夜的站台。')
    await script.locator('summary').filter({ hasText: '分析设置' }).click()
    await wheelToEnd(child, script.locator('.drama-script-body'))
    await reachable(button('开始分析', script))
    await click('关闭', script)

    await click('人物关系')
    const graph = lib.getByRole('region', { name: '人物关系' })
    await fitsWidth(graph)
    await graph.getByLabel('聚焦人物').selectOption({ index: 1 })
    await click('放大关系图', graph)
    await click('重置关系图布局', graph)
    await reachable(graph.locator('aside button').first())
    await click('按场制作')
    const production = lib.getByRole('region', { name: '按场制作' })
    await production.getByLabel('制作场次').selectOption({ index: 1 })
    await fitsWidth(production)
    const modes = production.getByRole('group', { name: '本场工作区' })
    if (await modes.isVisible()) {
      await modes.getByRole('button', { name: /本场素材/ }).click()
      await reachable(button('补漏', production))
      await modes.getByRole('button', { name: '本场镜头' }).click()
    }
    assert.equal(await button('导出本场视频素材', production).count(), 0)
    await reachable(button('新建本场画布', production))
    await click('本场站位图', production)
    const blocking = child.getByRole('dialog', { name: '人物站位图', exact: true })
    await fitsWidth(blocking)
    await reachable(blocking.getByRole('button').last())
    await click('全剧站位图', blocking)
    const batch = child.getByRole('dialog', { name: '全剧站位图', exact: true })
    await fitsWidth(batch)
    await reachable(batch.getByRole('button').last())
    await click('关闭全剧站位图', batch)
    await click('关闭站位图', blocking)
    await click('查看本场总表', production)
    const report = lib.getByRole('region', { name: '全剧总表' })
    await fitsWidth(report)
    await reachable(button('返回资产库', report))
    for (const name of ['按人查看', '资产清单', '按场查看']) await click(name, report)
    const lastScene = report.locator('.dr-report-index button').last()
    await reachable(lastScene)
    await lastScene.click()
    await fitsWidth(report.locator('.dr-report-scroll'))
    await click('制作本场', report)
    await production.waitFor()
    await click('资产列表')
    console.log('Verified categories, scrollable library and menus, identity, supplement, script analysis, graph, scene production and report at', size)
  }
  await click('分析剧本')
  await click('已有工作稿')
  await lib.getByLabel('原版工作稿 JSON', { exact: true }).setInputFiles(exampleJson)
  await click('校核并预览')
  await click('铺入资产库')
  await menu('查看总表')
  const original = lib.getByRole('region', { name: '原版全剧总表' })
  const reader = child.frameLocator('iframe[title="原版全剧总表阅读器"]')
  await reader.locator('button[data-view=scene]').waitFor()
  const frame = await (await reader.locator('body').elementHandle()).ownerFrame()
  await frame.waitForFunction(() => getComputedStyle(document.documentElement).colorScheme === 'dark')
  const darkReader = await frame.evaluate(() => getComputedStyle(document.body).backgroundColor)
  await switchLibraryTheme('light')
  await frame.waitForFunction(dark => getComputedStyle(document.body).backgroundColor !== dark, darkReader)
  for (const size of sizes) {
    await resize(...size)
    await reachable(button('返回资产库', original))
    await fitsWidth(reader.locator('html'))
    await reader.locator('button[data-view=scene]').click()
    const mobile = reader.locator('#mobile-directory')
    if (await mobile.isVisible()) await mobile.selectOption({ index: 1 })
    else await reader.locator('#directory .entry').last().click()
    await reachable(reader.locator('[data-dopi-action=filter]:visible').first())
    await reader.locator('button[data-view=assets]').click()
    await reachable(reader.locator('[data-dopi-action=locate]:visible').last())
  }
  await click('返回资产库', original)
  await child.close()
  console.log('Verified the original report reader, including scene selection and access to asset actions at every window size.')
}
