// Run after the desktop build with node tests/ux/drama-dossier-desktop.e2e.mjs --layout.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { unzipSync } from 'fflate'

export async function seedLibraryLayout(page, projectId, root, pickerLayout = false) {
  const { importDramaMasterTable } = createRequire(import.meta.url)('../../dist-electron/shared/drama/model.js')
  const zip = unzipSync(readFileSync(path.join(root, 'resources/drama-master-table/drama-master-table.zip')))
  const library = importDramaMasterTable(JSON.parse(Buffer.from(zip['drama-master-table/assets/example/末班车.json']).toString()))
  if (pickerLayout) {
    for (const asset of library.assets.filter(item => item.category === 'character')) {
      asset.importedWritingProfile = { mode: 'external', source: '角色定妆', fingerprint: 'fixture', promptSkillId: 'fixture:portrait' }
    }
    for (const asset of library.assets.filter(item => item.category === 'scene')) {
      asset.importedWritingProfile = { mode: 'builtin', source: '总表内置规范', fingerprint: 'fixture' }
    }
  }
  library.characterRelations = [{ from: 'ZHOU', to: 'LIN', sceneId: '01', label: '交票', quote: '平静地把一张缺角的红车票递给她' }]
  library.title = '末班车 · 第一集 · 夜班列车与失物招领处的来客'
  const images = Array.from({ length: 8 }, (_, i) => readFileSync(path.join(root, 'resources/onboarding-demo/shot-' + (i + 1) + '.jpg')).toString('base64'))
  await page.evaluate(async ({ projectId, library, images }) => {
    const api = window.oxlycDesktop.dramaAssets
    const history = []
    for (const [i, image] of images.entries()) {
      history.push(await api.image(projectId, '候选' + i + '.jpg', 'data:image/jpeg;base64,' + image))
    }
    const generation = { [library.assets[0].id]: { status: 'review', history } }
    const saved = await api.write(projectId, 0, { version: 1, library, layout: {}, generation })
    if (!saved.ok) throw Error('Could not seed the layout sample')
  }, { projectId, library, images })
}

const frame = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
const button = (loc, name) => loc.getByRole('button', { name, exact: true })

export async function verifyLibraryLayout({ app, child, lib, capture }) {
  const win = await app.browserWindow(child)
  const failures = []
  const surface = lib.locator('.drama-dossier')
  const detail = lib.locator('.drama-dossier-detail')
  const text = detail.locator('.drama-studio-text')
  const measurements = () => detail.evaluate(el => {
    const top = el.getBoundingClientRect().top
    return ['.drama-studio-choices', '.drama-studio-settings', '.drama-studio-output button.primary', '.drama-studio-text'].map(selector => {
      const r = el.querySelector(selector).getBoundingClientRect()
      return [Math.round(r.x), Math.round(r.y - top), Math.round(r.width)]
    })
  })
  async function size([width, height, zoom]) {
    await win.evaluate((w, [x, y, z]) => {
      if (w.isMaximized()) w.unmaximize()
      w.setContentSize(x, y)
      w.webContents.setZoomFactor(z)
    }, [width, height, zoom])
    await child.waitForFunction(w => Math.abs(innerWidth - w) < 5, width / zoom, { timeout: 4000 })
    await frame(child)
  }
  async function survey(label) {
    await frame(child)
    const data = await lib.evaluate(root => {
      const bars = [], leaks = []
      for (const el of [root, ...root.querySelectorAll('*')]) {
        if (!(el instanceof HTMLElement) || !el.clientWidth || !el.clientHeight || !el.checkVisibility()) continue
        const css = getComputedStyle(el)
        const x = el.scrollWidth - el.clientWidth
        const y = el.scrollHeight - el.clientHeight
        const name = el.classList[0] || el.tagName
        if (y > 1 && /scroll|auto/.test(css.overflowY)) bars.push(name + ':' + y)
        if (x > 1 && /scroll|auto/.test(css.overflowX)) bars.push(name + ':x' + x)
        if (x > 2 && el.matches('.drama-workspace,.drama-top,.drama-window-content,.drama-dossier,.drama-dossier-detail,.drama-studio-grid,.drama-studio-output,.drama-asset-list,.drama-scene-production,.dr-character-graph')) leaks.push([name, x])
      }
      return { size: [innerWidth, innerHeight], bars, leaks }
    })
    console.log(label, JSON.stringify(data))
    if (data.leaks.length) failures.push([label, data.leaks])
    if (data.bars.some(name => /^(drama-dossier-detail|drama-studio-text|dp-palette-quick|drama-studio-thumbs|drama-look-list|dd-side|dr-graph-scroll):/.test(name))) failures.push([label, data.bars])
  }
  const desktop = [1536, 950, 1]
  const compact = [860, 620, 1.25]
  await text.waitFor()
  assert.equal(await child.evaluate(() => document.documentElement.dataset.theme), process.argv.includes('--light') ? 'light' : 'dark')
  await size(desktop)
  await detail.locator('.drama-studio-hero img').evaluate(img => img.decode())
  await survey('short')
  await capture('short')
  const original = await measurements()
  await button(detail, '手动编辑').click()
  const edit = child.getByRole('dialog', { name: '编辑资产提示词' })
  await edit.getByLabel('主体提示词').fill('Long paragraph. ' + '雨夜站台，远处是被雨雾笼罩的淡黄色灯光。'.repeat(45) + '\n' + 'LongWord'.repeat(35) + ' end.')
  await button(edit, '保存提示词').click()
  await text.filter({ hasText: 'Long paragraph' }).waitFor()
  await frame(child)
  assert.deepEqual(await measurements(), original, 'Longer text should not move the controls or the start of the prompt')
  // Exercise real feedback without touching the desktop clipboard.
  await child.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async value => { window.layoutCopy = value } } })
  })
  const copy = button(detail, '复制完整提示词')
  const copyWidth = (await copy.boundingBox()).width
  await copy.click()
  await copy.getByText('已复制').waitFor()
  assert.equal((await copy.boundingBox()).width, copyWidth)
  assert.equal(await child.evaluate(() => window.layoutCopy), await text.innerText())
  await surface.evaluate(el => { el.scrollTop = 0 })
  const start = await text.boundingBox()
  await child.mouse.move(start.x + 16, start.y + 24)
  await child.mouse.wheel(0, 180)
  await child.waitForFunction(() => document.querySelector('.drama-dossier').scrollTop > 0, undefined, { timeout: 3000 })
  assert.equal(await text.evaluate(el => el.scrollTop), 0)
  assert.equal(await surface.evaluate(el => Math.round(el.querySelector('.dd-side').getBoundingClientRect().top - el.getBoundingClientRect().top)), 0)
  console.log('PASS wheel over full text, copy feedback and stable editing controls')
  for (const dimensions of [desktop, [1280, 760, 1], [1100, 740, 1], [980, 700, 1], compact, [800, 690, 1.5]]) {
    await size(dimensions)
    await surface.evaluate(el => { el.scrollTop = 0 })
    await survey('dossier')
    assert.equal(await detail.evaluate(el => el.querySelector('.drama-studio-right').offsetLeft >
      el.querySelector('.drama-studio-gallery').offsetLeft), dimensions[0] >= 980)
    await capture('long-' + dimensions[0])
    await detail.locator('.drama-studio-output').scrollIntoViewIfNeeded()
    await frame(child)
    await capture('output-' + dimensions[0])
  }
  for (const [view, selector] of [['总览', '.drama-asset-list'], ['按场制作', '.drama-scene-production'], ['人物关系', '.dr-character-graph']]) {
    await button(lib, view).click()
    await lib.locator(selector).waitFor()
    for (const dimensions of [desktop, compact, [800, 690, 1.5]]) {
      await size(dimensions)
      await survey(view)
      await capture(view + dimensions[0])
      if (view === '总览') {
        const first = lib.locator('.drama-card').first()
        await first.locator('.drama-name').click()
        await surface.waitFor()
        await survey('detail from overview')
        if (dimensions !== desktop) {
          const last = lib.locator('.dd-choices .dd-choice').last()
          await last.click()
          assert.equal(await last.getAttribute('aria-pressed'), 'true')
        }
        await button(lib, '管理资产').click()
        const details = lib.locator('.drama-inspector')
        await details.waitFor()
        await survey('inspector')
        await capture('inspector-' + dimensions[0])
        await button(details, '关闭资产详情').click()
        await button(lib, '总览').click()
        await first.locator('.drama-card-read').first().click()
        const reader = lib.locator('.drama-card-prompt')
        await reader.waitFor()
        await survey('reader')
        const prompt = reader.locator('textarea[readonly]')
        assert.match(await prompt.inputValue(), /Long paragraph/)
        assert.ok(await prompt.evaluate(f => f.clientHeight > 0 && f.scrollHeight <= f.clientHeight + 2))
        await capture('reader-' + dimensions[0])
        await button(reader, '关闭').click()
      }
      if (dimensions === desktop && view === '人物关系') {
        await button(lib, '全剧总览').click()
        await survey('分组总览')
        await button(lib, '查看连线图').click()
        const graph = lib.locator('.dr-graph-scroll')
        await button(lib, '放大关系图').click()
        assert.ok(await graph.evaluate(el => el.scrollWidth > el.clientWidth))
        await button(lib, '重置关系图布局').click()
        assert.ok(await graph.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
        await button(lib, '人物聚焦').click()
      }
    }
  }
  assert.deepEqual(failures, [])
}
