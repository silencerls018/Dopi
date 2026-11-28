import assert from 'node:assert/strict'
import path from 'node:path'
import { strToU8, zipSync } from 'fflate'

function wordFile(body) {
  const namespace = 'http://schemas.openxmlformats.org'
  return {
    name: '末班车剧本.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    buffer: Buffer.from(zipSync({
      '[Content_Types].xml': strToU8(`<Types xmlns="${namespace}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`),
      '_rels/.rels': strToU8(`<Relationships xmlns="${namespace}/package/2006/relationships"><Relationship Id="rId1" Type="${namespace}/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`),
      'word/document.xml': strToU8(`<w:document xmlns:w="${namespace}/wordprocessingml/2006/main"><w:body>${body}<w:sectPr/></w:body></w:document>`),
    })),
  }
}

async function visibleAction(form, button, mustScroll = false) {
  const before = await button.boundingBox()
  assert.ok(before, 'footer action is rendered')
  const geometry = await button.evaluate(el => {
    const b = el.getBoundingClientRect()
    const hit = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)
    return b.x >= 0 && b.right <= innerWidth + 1 && b.top >= 0 && b.bottom <= innerHeight + 1 && el.contains(hit)
  })
  assert.ok(geometry, 'action is fully visible and unobstructed before any scrolling')
  const body = form.locator(':scope > .drama-script-body')
  const scroll = await body.evaluate(el => { el.scrollTop = el.scrollHeight; return el.scrollTop })
  if (mustScroll) assert.ok(scroll > 0, 'exercise a genuinely scrollable body')
  const after = await button.boundingBox()
  assert.ok(Math.abs(after.y - before.y) < 1, 'scrolling the body must not move the footer')
  await body.evaluate(el => { el.scrollTop = 0 })
}

export async function verifyScriptImport({ app, page, lib, temp, exampleJson }) {
  await page.setViewportSize({ width: 1280, height: 860 })
  await page.getByRole('button', { name: '全剧资产库', exact: true }).click()
  await lib.getByRole('button', { name: '分析剧本', exact: true }).click()
  const form = lib.getByRole('region', { name: '用全场次总表拆剧本' })
  const button = name => form.getByRole('button', { name, exact: true })
  const selectScript = async file => {
    const waiting = page.waitForEvent('filechooser')
    await button('选择剧本文件').click()
    await (await waiting).setFiles(file)
  }
  const script = form.getByRole('textbox', { name: '剧本原文', exact: true })
  const first = 'SC01 候车室 夜 内'
  const closing = '林岚把票递给周叔。'
  const paragraph = text => '<w:p><w:r><w:t>' + text + '</w:t></w:r></w:p>'
  const table = '<w:tbl><w:tr><w:tc>' + paragraph('角色') + '</w:tc><w:tc>' + paragraph('周叔') + '</w:tc></w:tr></w:tbl>'
  const docx = wordFile(paragraph(first) + paragraph('末班车还没有来。') + table + paragraph(closing))
  await selectScript(docx)
  await page.waitForFunction(text => document.getElementById('drama-script-text')?.value.includes(text), closing)
  const imported = await script.inputValue()
  assert.match(imported, /SC01 候车室 夜 内\s+末班车还没有来。\s+角色\s+周叔\s+林岚把票递给周叔。/u)
  await selectScript(wordFile(''))
  await form.getByRole('alert').waitFor()
  assert.equal(await script.inputValue(), imported, 'a blank document preserves the previous screenplay')
  const pdfBytes = await app.evaluate(async ({ BrowserWindow }) => {
    const window = new BrowserWindow({ show: false })
    try {
      await window.loadURL('data:text/html,<p>SC02 - Night platform</p><p>The last train departs.</p>')
      return Array.from(await window.webContents.printToPDF({}))
    } finally { window.destroy() }
  })
  await selectScript({ name: 'night-platform.pdf', mimeType: 'application/pdf', buffer: Buffer.from(pdfBytes) })
  await page.waitForFunction(() => document.getElementById('drama-script-text')?.value.includes('The last train departs.'))
  const markdown = { name: '草稿.md', mimeType: 'text/markdown', buffer: Buffer.from('# 候车室\n\n售票窗已熄灯。') }
  await selectScript(markdown)
  await page.waitForFunction(() => document.getElementById('drama-script-text')?.value.includes('售票窗已熄灯'))
  await selectScript(docx)
  await page.waitForFunction(text => document.getElementById('drama-script-text')?.value === text, imported)
  const changeSource = button('更换拆解方式')
  if (await changeSource.isVisible()) await changeSource.click()
  await form.getByRole('button', { name: /Codex/u }).click()
  await button('收起').click()
  await changeSource.waitFor()
  assert.equal(await script.inputValue(), imported)
  assert.equal(await form.getByRole('group', { name: '拆解智能体' }).count(), 0)
  await visibleAction(form, button('开始分析'))
  await form.screenshot({ path: path.join(temp, 'screenplay-import-desktop.png') })

  await button('已有工作稿').click()
  await form.getByText('对照剧本原文（选填）', { exact: true }).click()
  await selectScript(docx)
  const compare = form.getByRole('textbox', { name: '校核用剧本原文', exact: true })
  await page.waitForFunction(text => document.querySelector('textarea[aria-label="校核用剧本原文"]')?.value === text, imported)
  await compare.fill('')
  await form.getByLabel('原版工作稿 JSON', { exact: true }).setInputFiles(exampleJson)
  await button('校核并预览').click()
  await form.getByRole('heading', { name: '核对分析结果' }).waitFor()
  await page.setViewportSize({ width: 480, height: 620 })
  await form.getByText('查看资产、出场与原文依据', { exact: true }).click()
  const scope = form.getByRole('combobox', { name: '核对场次' })
  const scenes = await scope.locator('option').evaluateAll(rows => rows.map(row => row.value).filter(Boolean))
  assert.ok(scenes.length > 1)
  await scope.selectOption(scenes[1])
  assert.equal(await scope.inputValue(), scenes[1])
  await form.getByText('未对照剧本原文，以下摘句来自工作稿。').waitFor()
  await visibleAction(form, button('铺入资产库'), true)
  await button('返回工作稿').click()
  await button('返回剧本分析').click()
  assert.equal(await script.inputValue(), imported)
  await visibleAction(form, button('开始分析'))
  await changeSource.click()
  await visibleAction(form, button('开始分析'), true)
  await button('收起').click()
  await app.evaluate(() => { globalThis.dramaWritingError = '模拟本地连接中断' })
  await button('开始分析').click()
  const retry = button('继续第 1 段')
  await retry.waitFor()
  await form.getByRole('alert').filter({ hasText: '模拟本地连接中断' }).waitFor()
  await page.setViewportSize({ width: 1280, height: 860 })
  await visibleAction(form, retry)
  await page.setViewportSize({ width: 480, height: 620 })
  await visibleAction(form, retry)
  await form.screenshot({ path: path.join(temp, 'screenplay-retry-compact.png') })
  await app.evaluate(() => { globalThis.dramaWritingError = '已收到本次重试' })
  await retry.click()
  await form.getByRole('alert').filter({ hasText: '已收到本次重试' }).waitFor()
  console.log('Verified DOCX paragraphs and table cells, PDF, Markdown, blank-file recovery and draft comparison. Analysis and retry actions stayed visible at both sizes.', temp)
}
