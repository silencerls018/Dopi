import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import path from 'node:path'

// Use the child window's real mouse to distinguish dragging UI labels from selecting script text.
export async function dragAcrossText(first, last = first) {
  await first.scrollIntoViewIfNeeded()
  const edge = (locator, end) => locator.evaluate((el, end) => {
    const range = el.ownerDocument.createRange()
    range.selectNodeContents(el)
    const rects = [...range.getClientRects()]
    const rect = end ? rects.at(-1) : rects[0]
    return { x: end ? rect.right - 1 : rect.left + 1, y: rect.top + rect.height / 2 }
  }, end)
  const start = await edge(first, false)
  const finish = await edge(last, true)
  const mouse = first.page().mouse
  await mouse.move(start.x, start.y)
  await mouse.down()
  await mouse.move(finish.x, finish.y, { steps: 10 })
  await mouse.up()
  return first.evaluate(el => el.ownerDocument.getSelection().toString())
}

// Hold the local provider at each boundary so the assertions observe the real IPC path.
export async function localBreakdownStream() {
  let response, requests = 0, requestBody = ''
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    requestBody = Buffer.concat(chunks).toString('utf8')
    requests++
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
    res.flushHeaders()
    response = res
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const send = (content, finish_reason = null) => {
    response.write('data: ' + JSON.stringify({ id: 'local', model: 'shared-test-model', object: 'chat.completion.chunk',
      created: 1, choices: [{ index: 0, delta: { content }, finish_reason }] }) + '\n\n')
  }
  return {
    baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1',
    received: () => Boolean(response),
    send, finish: () => { send('', 'stop'); response.end('data: [DONE]\n\n') },
    requests: () => requests,
    requestBody: () => requestBody,
    close: () => { server.closeAllConnections(); server.close() },
  }
}

export async function verifyBreakdownProgress({ app, page, provider, temp, sample }) {
  const entry = page.getByRole('button', { name: '全剧资产库', exact: true })
  const opened = app.waitForEvent('window')
  await entry.click()
  const child = await opened
  const library = child.locator('dialog.drama-workspace')
  await library.getByRole('button', { name: '分析剧本', exact: true }).click()
  const form = library.getByRole('region', { name: '用全场次总表拆剧本' })
  const script = '01　内景　候车室　夜\n钟声响起。\n\n钟停在十点。'
  await form.getByRole('textbox', { name: '剧本原文' }).fill(script)
  const changeSource = form.getByRole('button', { name: '更换拆解方式' })
  if (await changeSource.isVisible()) await changeSource.click()
  await form.getByRole('button', { name: /验收连接 B/ }).click()
  await form.getByRole('button', { name: '开始分析', exact: true }).click()
  await form.getByText('等待模型回复', { exact: true }).waitFor()
  await child.waitForFunction(() => document.querySelector('time[aria-label="本次用时"]')?.textContent > '00:00')
  assert.ok(provider.received())
  const partial = '{"meta":{"title":"候车室"'
  provider.send(partial)
  await form.getByText('正在接收正文', { exact: true }).waitFor()
  await form.getByText('已收到 ' + partial.length + ' 字符', { exact: true }).waitFor()
  const meter = form.getByRole('progressbar', { name: '已保存分段' })
  assert.equal(await meter.getAttribute('value'), '0')
  await form.getByRole('button', { name: '返回资产库', exact: true }).click()
  await library.getByRole('button', { name: '查看拆解进度', exact: true }).click()
  await form.getByText('已收到 ' + partial.length + ' 字符', { exact: true }).waitFor()
  await form.screenshot({ path: path.join(temp, 'breakdown-progress.png') })
  await form.getByRole('button', { name: '后台运行', exact: true }).click()
  const canvasEntry = page.getByRole('button', { name: '查看拆解进度', exact: true })
  await canvasEntry.waitFor()
  assert.match(await canvasEntry.innerText(), /正在接收正文/u)
  const [prop, , prompt] = sample.assets.道具资产.find(row => row[0].includes('圆钟'))
  const work = { meta: { title: '候车室', style: sample.meta.style, source: '剧本' }, roles: [], rows: [],
    assets: { 人物资产: [], 场景资产: [], 道具资产: [[prop, '场次 01', prompt]] },
    scene_index: [{ sc: '01', scname: '候车室', props: [prop] }],
    source_check: { '01': [{ quote: '走廊里响起钟声。', props: [prop] }] } }
  assert.ok(JSON.stringify(work).startsWith(partial))
  provider.send(JSON.stringify(work).slice(partial.length))
  provider.finish()
  await canvasEntry.getByText('工作稿已收到，需修正', { exact: true }).waitFor()
  const reopened = app.waitForEvent('window')
  await canvasEntry.click()
  const review = (await reopened).getByRole('region', { name: '用全场次总表拆剧本' })
  const check = review.getByRole('button', { name: '本地校核并保存本段' })
  for (const attempt of [1, 2]) {
    await check.click()
    await review.getByText('第 ' + attempt + ' 次本地校核未通过', { exact: true }).waitFor()
    await review.getByRole('alert').filter({ hasText: '走廊里响起钟声。' }).waitFor()
  }
  await review.getByRole('button', { name: '定位第 01 场摘句' }).click()
  const source = review.getByRole('textbox', { name: '本段剧本原文' })
  const lastLine = await source.evaluate(el => {
    const css = el.ownerDocument.defaultView.getComputedStyle(el)
    return { x: parseFloat(css.paddingLeft) + 12, y: parseFloat(css.paddingTop) + 3.5 * parseFloat(css.lineHeight) }
  })
  await source.click({ position: lastLine, clickCount: 3 })
  assert.equal(await review.getByRole('textbox', { name: '替换摘句' }).inputValue(), '钟停在十点。')
  await review.screenshot({ path: path.join(temp, 'local-check-quote.png') })
  await review.getByRole('button', { name: '替换并重新校核' }).click()
  await review.getByText('第 1 段已通过校核并保存', { exact: true }).waitFor()
  const saved = await page.evaluate(async () => (await window.oxlycDesktop.dramaAssets.readDraft('drama-ui-test')).value.draft)
  assert.equal(saved.completed, 1)
  assert.equal(saved.raw.source_check['01'][0].quote, '钟停在十点。')
  await review.getByRole('button', { name: '校核并预览' }).click()
  await review.getByRole('heading', { name: '核对分析结果' }).waitFor()
  const title = review.getByRole('heading', { name: '候车室', exact: true })
  const stats = review.getByText(/^新增 \d+ 项，匹配已有/u)
  assert.equal(await dragAcrossText(title, stats), '', 'dragging across the review summary must not select UI labels')
  await review.getByRole('button', { name: '单独做道具', exact: true }).click()
  await review.getByText('查看资产、出场与原文依据', { exact: true }).click()
  const quote = review.locator('blockquote').filter({ hasText: '钟停在十点。' })
  assert.equal(await dragAcrossText(quote), '钟停在十点。', 'original evidence must remain selectable for copying')
  await review.getByRole('button', { name: '铺入资产库', exact: true }).click()
  const assetWindow = review.page().locator('dialog.drama-workspace')
  await assetWindow.getByRole('button', { name: /^查看 .*圆钟/u }).click()
  await assetWindow.getByRole('button', { name: '生成图片', exact: true }).click()
  const plan = assetWindow.getByRole('region', { name: '批量出图计划' })
  await plan.getByRole('region', { name: '选择本次写词方式' }).waitFor()
  assert.ok(await plan.getByRole('radio', { name: '跟随项目' }).isChecked())
  const direct = plan.getByRole('radio', { name: '直接使用资产卡现有提示词' })
  assert.equal(await direct.isChecked(), false)
  await direct.click()
  assert.equal(await plan.getByRole('textbox', { name: '成品提示词', exact: true }).inputValue(), prompt)
  assert.equal(await plan.getByRole('region', { name: '选择本次写词方式' }).count(), 0)
  assert.equal(provider.requests(), 1)
  await plan.getByRole('radio', { name: '跟随项目' }).click()
  const actualSkill = await page.evaluate(async () => {
    const api = window.oxlycDesktop.dramaAssets
    const inventory = await api.listWritingSkills('drama-ui-test')
    return inventory.entries.find(skill => skill.id === inventory.projectDefault).name
  })
  await plan.getByRole('group', { name: '文本模型 API' }).getByRole('button', { name: /验收连接 B/ }).click()
  await plan.getByRole('button', { name: '预览提示词', exact: true }).click()
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { clearInterval(timer); reject(Error('Missing Skill writing request')) }, 10000)
    const timer = setInterval(() => { if (provider.requests() === 2) { clearInterval(timer); clearTimeout(timeout); resolve() } }, 25)
  })
  assert.ok(provider.requestBody().includes(actualSkill))
  const rewritten = '候车室墙上的圆钟停在十点，天光映在磨损的玻璃上。'
  provider.send(rewritten)
  provider.finish()
  const imageReview = assetWindow.getByRole('region', { name: '确认生图提示词', exact: true })
  await imageReview.waitFor()
  assert.equal(await imageReview.getByRole('textbox', { name: '成品提示词', exact: true }).inputValue(), rewritten)
  assert.ok((await imageReview.innerText()).includes(actualSkill))
  console.log('Verified live reply counts, elapsed time, saved segments and background feedback. Evidence:', temp)
}
