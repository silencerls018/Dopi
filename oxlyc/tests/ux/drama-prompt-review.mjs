import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import path from 'node:path'

/** Real library window, project persistence and candidate handoff. Only the model is a fixture. */
export async function verifyPromptReview({ app, page, temp, sample }) {
  const button = (parent, name) => parent.getByRole('button', { name, exact: typeof name === 'string' })
  const open = async () => {
    const opening = app.waitForEvent('window')
    await button(page, '全剧资产库').click()
    const child = await opening
    child.setDefaultTimeout(8000)
    const lib = child.locator('dialog.drama-workspace')
    await lib.waitFor()
    return { child, lib }
  }
  const title = '薄雾车站'
  const data = structuredClone(sample)
  data.meta.title = title
  data.assets.道具资产[0][0] = data.rows[0].props[0] = '缺角红车票'
  data.assets.场景资产[0][2] = '雨夜的候车室，成排的旧木椅，墙上的挂钟停在十点。'
  const scenes = ['月台尽头', '站前广场', '行李寄存处', '站长办公室', '车站天桥', '列车餐车', '旧隧道', '山间小站', '滨海铁路', '城南车站一层通往地下换乘大厅的长廊与检票闸机']
  for (const name of scenes) {
    data.assets.场景资产.push([name, '1-1', name + '，蓝调时刻。'])
    data.rows[0].scenes.push(name)
  }
  const first = await open()
  await button(first.lib, '导入已有工作稿').click()
  await first.lib.locator('.drama-file input').setInputFiles({ name: 'station.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) })
  await button(first.lib, '铺入资产库').click()
  await button(first.lib, '批量制作').waitFor()
  await first.child.close()

  const project = 'drama-ui-test'
  await page.evaluate(async project => {
    const api = window.oxlycDesktop.dramaAssets
    const { document: doc, revision } = await api.read(project)
    const hand = doc.library.assets.find(a => a.name === '站长办公室')
    hand.prompt = '木桌上只有一盏绿灯。'
    const empty = doc.library.assets.find(a => a.name === '月台尽头')
    empty.prompt = empty.sourcePrompt = ''
    if (!(await api.write(project, revision, doc)).ok) throw Error('fixture write failed')
    const writer = await api.importWritingSkill(project, 'directory')
    await api.setWritingDefault(project, writer.id)
    localStorage.setItem('oxlyc:canvas-assistant:v1:' + JSON.stringify([project, 'canvas-1-1']), JSON.stringify({ mode: 'native', agent: 'codex' }))
  }, project)
  const { child, lib } = await open()
  const issues = []
  child.on('pageerror', error => issues.push(error.message))
  const win = await app.browserWindow(child)
  const resize = async (width, height, zoom) => {
    await win.evaluate((w, size) => { w.setContentSize(...size.slice(0, 2)); w.webContents.setZoomFactor(size[2]) }, [width, height, zoom])
    await child.waitForFunction(([w, h, z]) => Math.abs(innerWidth - w / z) <= 2 && Math.abs(innerHeight - h / z) <= 2, [width, height, zoom])
  }
  const shot = async (name, target) => {
    const file = path.join(temp, name + '.png')
    if (target) return target.screenshot({ path: file, animations: 'disabled' })
    const png = await win.evaluate(async w => (await w.webContents.capturePage()).toPNG().toString('base64'))
    writeFileSync(file, Buffer.from(png, 'base64'))
  }
  console.log('Prompt review screenshots', temp)
  const bar = lib.getByRole('region', { name: '批量写提示词' })
  const review = lib.getByRole('region', { name: '提示词审核' })
  const selection = lib.getByRole('region', { name: '批量制作' })
  const openRewrite = () => page.evaluate(projectId => {
    window.dispatchEvent(new CustomEvent('oxlyc:open-drama-assets', { detail: { projectId, openRewrite: true } }))
  }, project)
  const resume = () => button(lib, '查看候选提示词').click()
  const selected = name => lib.getByRole('checkbox', { name, exact: true })
  const result = name => selected('采纳 ' + name)
  const category = key => lib.locator('.drama-category-filters [data-category="' + key + '"]').click()
  const ticket = '缺角红车票'
  const prompt = '红色票纸，缺角有细小绒边。'
  const current = name => page.evaluate(async ({ project, name }) =>
    (await window.oxlycDesktop.dramaAssets.read(project)).document.library.assets.find(a => a.name === name).prompt, { project, name })
  try {
    await resize(1240, 800, 1)
    // The assistant entry still supports building a selection across several filters.
    await openRewrite()
    await bar.locator('.studio-picker-value').getByText('production-stills').waitFor()
    await bar.locator('.studio-picker-row').click()
    const picker = child.getByRole('dialog', { name: '写词方式', exact: true })
    await picker.getByRole('radio', { name: '使用总表默认规则' }).click()
    await bar.locator('.studio-picker-value').getByText('按总表规则写词').waitFor()
    await bar.locator('.studio-picker-row').click()
    await picker.getByRole('radio', { name: '跟随项目' }).click()
    await bar.locator('.studio-picker-value').getByText('production-stills').waitFor()
    await button(bar, '只选缺词资产').click()
    await button(bar, '开始写词（1）').waitFor()
    await category('prop')
    await selected(ticket).check()
    await bar.getByText('另有 1 项不在当前列表').waitFor()
    await category('all')
    await selected('候车室').check()
    await category('scene')
    await shot('board')
    await resize(800, 560, 1.5)
    assert.ok(await bar.evaluate(node => node.scrollWidth <= node.clientWidth))
    await shot('compact-board')
    await resize(1240, 800, 1)
    await category('all')
    await button(bar, '清空').click()
    await button(bar, '退出').click()
    await button(lib, '批量制作').click()
    await selected('月台尽头').check()
    await selected(ticket).check()
    await selection.getByText('仅处理已选 2 项').waitFor()
    await button(selection, '批量写词').click()
    await button(bar, '开始写词（2）').waitFor()
    assert.equal(await lib.locator('.drama-writing-target').count(), 2)
    assert.ok(await selected(ticket).isChecked())
    assert.ok(await selected('月台尽头').isChecked())
    assert.equal(await button(bar, /清空|全选/).count(), 0)
    await button(bar, '只选缺词资产').click()
    assert.equal(await selected(ticket).isChecked(), false)
    assert.ok(await selected('月台尽头').isChecked())
    await button(bar, '返回选择').click()
    await selection.getByText('仅处理已选 2 项').waitFor()
    await button(selection, '清空选择').click()
    await selected(ticket).check()
    await button(selection, '批量写词').click()
    await button(bar, '开始写词（1）').waitFor()
    assert.equal(await lib.locator('.drama-writing-target').count(), 1)
    assert.ok(await selected(ticket).isChecked())
    await app.evaluate(() => { globalThis.dramaWritingError = '模拟连接中断' })
    await button(bar, '开始写词（1）').click()
    await bar.getByRole('alert').filter({ hasText: '模拟连接中断' }).waitFor()
    assert.notEqual(await current(ticket), prompt)
    await app.evaluate(() => { globalThis.dramaWritingError = null })
    await button(bar, '继续写剩余（1）').click()
    await review.getByText(prompt, { exact: true }).waitFor()
    await result(ticket).uncheck()
    await button(review, '稍后处理').click()
    await lib.locator('.rewrite-pending', { hasText: '1 项待审核' }).waitFor()
    assert.notEqual(await current(ticket), prompt)
    await resume()
    await result(ticket).waitFor()
    assert.equal(await result(ticket).isChecked(), false)
    await result(ticket).check()
    await button(review, '应用选中项（1）').click()
    await review.waitFor({ state: 'hidden' })
    assert.equal(await current(ticket), prompt)
    await button(selection, '退出批量').click()
    const expected = await app.evaluate(async (_, project) => {
      const request = args => globalThis.rewriteExistingAssets(project, { promptSkill: '', ...args })
      const all = await request({ action: 'read' })
      const assetIds = all.available.filter(asset => asset.category === 'scene').map(asset => asset.id)
      const job = await request({ action: 'read', assetIds })
      const changes = job.available.filter(asset => assetIds.includes(asset.id)).map(asset => ({ id: asset.id, prompt: asset.name === '候车室'
        ? '中景，雨水沿候车室的玻璃滑落。钨丝灯在一排深棕色长椅上投下暖光，窗外列车的灯带从左向右缓慢掠过。'
        : asset.name + '，天光映在湿润的地面，远处亮起几盏暖灯。' }))
      const receipt = await request({ action: 'submit', assetIds, changes, version: job.version })
      if (receipt.status !== 'preview') throw Error(JSON.stringify(receipt))
      return changes.length
    }, project)
    assert.ok(expected > 8)
    await openRewrite()
    await review.getByText(expected + ' 项待审核').waitFor()
    assert.equal(await result('站长办公室').isChecked(), false)
    assert.equal(await review.locator('.drama-skill-list, .studio-picker-row').count(), 0)
    await shot('review', review)
    await button(review, '查看对比 候车室').click()
    await shot('compare', review)
    const narrowButton = button(review, /^应用选中项/)
    for (const [width, height, zoom] of [[1024, 640, 1.25], [800, 560, 1.5]]) {
      await resize(width, height, zoom)
      const rect = await narrowButton.boundingBox()
      await review.locator('.prompt-review-scroll').evaluate(node => { node.scrollTop = node.scrollHeight })
      const next = await narrowButton.boundingBox()
      assert.ok(rect && next && Math.abs(rect.y - next.y) < 1)
      assert.ok(await review.evaluate(node => node.scrollWidth <= node.clientWidth && node.scrollHeight <= node.clientHeight + 1))
      assert.ok(await narrowButton.evaluate(node => {
        const rect = node.getBoundingClientRect()
        return rect.bottom <= innerHeight && rect.right <= innerWidth &&
          node.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
      }))
      await narrowButton.click({ trial: true })
      await shot('compact-' + width)
    }
    await resize(1240, 800, 1)
    await child.evaluate(() => {
      const html = document.documentElement
      html.dataset.theme = 'light'
      html.dataset.oxlycColorScheme = 'light'
      html.setAttribute('data-mantine-color-scheme', 'light')
      html.style.colorScheme = 'light'
      document.querySelector('.prompt-review-scroll').scrollTop = 0
    })
    await shot('light', review)
    await button(review, /^仅选缺词/).click()
    await button(review, '应用选中项（1）').click()
    await review.waitFor({ state: 'hidden' })
    assert.equal(await current('站长办公室'), '木桌上只有一盏绿灯。')
    assert.match(await current('月台尽头'), /天光/)
    await resume()
    await review.getByText(expected - 1 + ' 项待审核').waitFor()
    await button(review, '放弃本批').click()
    await button(review, '取消').click()
    await button(review, '放弃本批').click()
    await button(review, '放弃并重选').click()
    await bar.waitFor()
    await child.keyboard.press('Escape')
    await bar.waitFor({ state: 'hidden' })
    await lib.waitFor()
    assert.deepEqual(issues, [])
    console.log('Verified batch selection, real preview persistence, protected edits, partial adoption and compact layouts.')
  } catch (error) {
    console.error((await lib.innerText()).slice(-500))
    await shot('review-failure')
    throw error
  }
}
