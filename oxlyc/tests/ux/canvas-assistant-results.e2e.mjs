import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-native-assistant.fixture.tsx', 'canvas-assistant-results', async (page, { base, output }) => {
  await page.setViewportSize({ width: 1200, height: 820 })
  await page.goto(base + '?receipts=1&theme=dark')
  await page.getByRole('button', { name: '选择本机智能体', exact: true }).click()
  assert.equal(await page.getByRole('dialog', { name: '选择本机智能体', exact: true }).count(), 0)
  const nodes = [
    { id: 'doc', kind: 'text', title: '人物物料清单.md', categoryId: 'cast', position: { x: 40, y: 70 }, size: { width: 300, height: 230 },
      result: { id: 'doc-result', type: 'text', text: '第一批角色资产\n云朵 · 陆时衍\n统一画幅与人物设定', createdAt: 1 } },
    { id: 'image', kind: 'image', title: '云朵角色卡.png', categoryId: 'cast', position: { x: 600, y: 70 }, size: { width: 360, height: 240 },
      result: { id: 'image-result', type: 'image', url: '/image/fixture.png', createdAt: 1 } },
  ]
  const groups = [{ id: 'characters', name: '第一批人物', categoryId: 'cast', nodeIds: ['doc', 'image'], collapsed: true, createdAt: 1, updatedAt: 1 }]
  await page.evaluate(({ nodes, groups }) => nativeCanvasFixture.seedCanvas(nodes, groups), { nodes, groups })
  await page.evaluate(() => nativeCanvasFixture.resize(420))
  const input = page.getByRole('textbox', { name: '画布助手输入' })
  await input.fill('整理第一批人物，给我文件和画布位置。')
  await page.getByRole('button', { name: '发送', exact: true }).click()
  const scope = { projectId: 'native-fixture', canvasId: 'canvas-one' }
  const refs = [{ ...scope, kind: 'node', id: 'doc', label: '人物物料清单.md' },
    { ...scope, kind: 'node', id: 'image', label: '云朵角色卡.png' }, { ...scope, kind: 'group', id: 'characters', label: '第一批人物' }]
  const activity = { id: 'create', toolName: 'oxlyc_add_nodes', label: '创建人物资料', status: 'running', startedAt: 1 }
  await page.evaluate(activity => nativeCanvasFixture.emit({ type: 'canvas-activity', activity }), activity)
  await page.evaluate(refs => nativeCanvasFixture.emit({ type: 'canvas-activity', activity: {
    id: 'fee-notice', kind: 'notice', toolName: 'oxlyc_generate', label: '生成费用提醒', status: 'done',
    message: '即将生成图片，可能消耗图片额度或产生费用；按本次任务授权继续执行。', references: refs,
  } }), [refs[1]])
  await page.getByRole('note', { name: '生成费用提醒' }).waitFor()
  assert.equal(await page.getByRole('note', { name: '生成费用提醒' }).isVisible(), true)
  assert.equal(await page.getByRole('region', { name: '待确认操作' }).count(), 0)
  const process = page.locator('.canvas-chat__activity').last()
  await process.waitFor()
  assert.equal(await process.getAttribute('open'), null)
  assert.equal(await page.getByRole('region', { name: '本轮画布结果' }).count(), 0)
  const fileName = 'N01-N10 分镜节点提示词.md'
  const filePath = path.win32.join('d:/Studio Projects/测试 剧组/.oxlyc/native-canvas/fixture/workspace', fileName)
  const sketch = './exports/分镜.png', broken = './exports/损坏.png'
  const mediaFile = '2ee6e9c655651fc84542a8e9fac415ef2b8390f6460252dbc23cdb9ed069f2df.png'
  const mediaPath = '.oxlyc/drama-media/' + mediaFile
  const mediaUrl = `oxlyc-local://asset/${scope.projectId}/${mediaPath}`
  const absoluteImagePath = path.win32.join('D:/Studio Projects/测试 剧组', mediaPath)
  const reply = [
    '角色资料已整理到 第一批人物。清单：`人物物料清单.md`；图片：云朵角色卡.png。',
    '**文件：** `' + filePath + '`', '[参考文档](https://example.org/guide.md)',
    `![JACK MILLER 原始垫图](${mediaUrl})`, '`' + absoluteImagePath + '`',
    `![站位图](${sketch})`, `![待修复](${broken})`,
  ].join('\n\n')
  await page.evaluate(({ activity, refs, reply }) => {
    nativeCanvasFixture.emit({ type: 'canvas-activity', activity: { ...activity, status: 'done', finishedAt: 2, references: refs } })
    nativeCanvasFixture.emit({ type: 'result', result: { text: reply } })
  }, { activity, refs, reply })
  const results = page.getByRole('region', { name: '本轮画布结果' })
  await results.waitFor()
  const body = page.locator('.canvas-chat__body')
  const verifyImages = async () => {
    for (const alt of ['JACK MILLER 原始垫图', '站位图']) {
      const image = body.getByRole('img', { name: alt, exact: true })
      await image.waitFor()
      assert.equal(await image.evaluate(async element => {
        await element.decode()
        return element.naturalWidth > 0 && element.naturalHeight > 0
      }), true)
    }
    await page.waitForFunction(() => nativeCanvasAudit.imagePreviews.some(item => item.path.endsWith('损坏.png')))
    const previewCalls = await page.evaluate(() => nativeCanvasAudit.imagePreviews)
    for (const file of [mediaUrl, sketch, broken]) assert.ok(previewCalls.some(item => item.projectId === scope.projectId && item.path === file))
    assert.equal(previewCalls.some(item => item.path === absoluteImagePath), false)
    assert.equal(await body.getByRole('img', { name: mediaFile, exact: true }).count(), 0)
    await body.getByRole('button', { name: '在文件夹中显示：损坏.png', exact: true }).waitFor()
    await body.getByRole('img', { name: '待修复', exact: true }).waitFor({ state: 'hidden' })
    await body.getByRole('button', { name: '打开文件：' + mediaFile, exact: true }).waitFor()
  }
  await verifyImages()
  assert.equal(await results.locator('.canvas-chat__result').count(), 3)
  assert.equal(await process.getAttribute('open'), null)
  await page.locator('.canvas-chat__body').getByRole('button', { name: '定位 人物物料清单.md', exact: true }).click()
  await page.waitForFunction(() => nativeCanvasFixture.canvasState().selected[0] === 'doc' && nativeCanvasAudit.viewports.length > 0)
  assert.equal(await page.evaluate(() => nativeCanvasFixture.canvasState().category), 'cast')
  assert.equal(await page.evaluate(() => nativeCanvasFixture.canvasState().groups[0].collapsed), false)
  await results.getByRole('button', { name: '定位 第一批人物', exact: true }).click()
  await page.waitForFunction(() => nativeCanvasFixture.canvasState().selected.length === 2)
  assert.deepEqual((await page.evaluate(() => nativeCanvasFixture.canvasState().selected)).sort(), ['doc', 'image'])
  const frame = await page.evaluate(() => nativeCanvasAudit.viewports.at(-1))
  assert.ok(Number.isFinite(frame.zoom) && Number.isFinite(frame.offset.x) && frame.zoom <= 1)
  await process.locator('summary').click()
  await process.getByText('已完成', { exact: true }).waitFor()
  await process.locator('summary').click()
  await page.screenshot({ path: path.join(output, 'results-dark.png') })
  // Renames keep identity and historical links; missing targets never select a same-name node.
  const renamed = nodes.map(node => node.id === 'doc' ? { ...node, title: '人物清单.v2.md' } : node)
  await page.evaluate(({ nodes, groups }) => nativeCanvasFixture.seedCanvas(nodes, groups), { nodes: renamed, groups })
  await results.getByRole('button', { name: '定位 人物清单.v2.md', exact: true }).waitFor()
  await page.locator('.canvas-chat__body').getByRole('button', { name: '定位 人物清单.v2.md', exact: true }).click()
  assert.deepEqual(await page.evaluate(() => nativeCanvasFixture.canvasState().selected), ['doc'])
  await page.evaluate(({ nodes, groups }) => nativeCanvasFixture.seedCanvas(nodes, groups), { nodes: [renamed[1], { ...renamed[0], id: 'same-name-other' }], groups })
  assert.equal(await results.getByRole('button', { name: /人物物料清单.md，素材已移除/ }).isDisabled(), true)
  await page.evaluate(({ nodes, groups }) => nativeCanvasFixture.seedCanvas(nodes, groups), { nodes, groups })
  // Actual persisted metadata is hydrated after a full page reload.
  await page.waitForFunction(() => (sessionStorage.getItem('receipt-conversations') || '').includes('canvasReferences'))
  await page.reload()
  await page.evaluate(({ nodes, groups }) => nativeCanvasFixture.seedCanvas(nodes, groups), { nodes, groups })
  await page.getByRole('region', { name: '本轮画布结果' }).waitFor()
  await page.getByRole('note', { name: '生成费用提醒' }).waitFor()
  await verifyImages()
  const openFile = body.getByRole('button', { name: '打开文件：' + fileName, exact: true })
  const revealFile = body.getByRole('button', { name: '在文件夹中显示：' + fileName, exact: true })
  assert.equal(await body.getByRole('link', { name: '参考文档' }).getAttribute('href'), 'https://example.org/guide.md')
  assert.equal((await body.innerText()).includes(filePath), false, 'the generated file is displayed by name')
  await openFile.click()
  await revealFile.click()
  await body.getByRole('button', { name: '在文件夹中显示：损坏.png', exact: true }).click()
  assert.deepEqual(await page.evaluate(() => nativeCanvasAudit.fileActions),
    [...['open', 'reveal'].map(action => ({ projectId: scope.projectId, path: filePath, action })),
      { projectId: scope.projectId, path: broken, action: 'reveal' }])
  await page.evaluate(() => { nativeCanvasAudit.repairedImage = true })
  await body.getByRole('button', { name: '重试预览', exact: true }).click()
  const repaired = body.getByRole('img', { name: '待修复', exact: true })
  await repaired.waitFor()
  assert.ok(await repaired.evaluate(async image => { await image.decode(); return image.naturalWidth > 0 }))
  await page.evaluate(() => { nativeCanvasAudit.rejectNextFileAction = true })
  await openFile.focus()
  await openFile.press('Enter')
  await body.getByRole('alert').waitFor()
  await openFile.click()
  await body.getByRole('alert').waitFor({ state: 'hidden' })
  assert.equal(await page.locator('.canvas-chat__activity').getAttribute('open'), null)
  await page.getByRole('region', { name: '本轮画布结果' }).getByRole('button', { name: '定位 第一批人物', exact: true }).click()
  await page.waitForFunction(() => nativeCanvasFixture.canvasState().selected.length === 2)
  for (const [width, panel] of [[360, 320], [1200, 420]]) {
    await page.setViewportSize({ width, height: 820 })
    await page.evaluate(value => nativeCanvasFixture.resize(value), panel)
    assert.equal(await page.locator('.canvas-assistant').evaluate(element => element.scrollWidth <= element.clientWidth + 1), true)
    assert.equal(await page.locator('.canvas-chat__message').evaluate(element => element.scrollWidth <= element.clientWidth + 1), true)
    await page.screenshot({ path: path.join(output, `results-${width}.png`) })
  }
  console.log('PASS canvas result UI: receipts, stable canvas references, inline image decoding before/after reload, broken-image fallback, file actions and narrow layout')

  // Both canvases contain the same physical node ID and title, but have different real image files.
  await page.route('**/receipt-test/*/*.png', route => {
    const file = new URL(route.request().url()).pathname.endsWith('/01B.png') ? 'reference-a.png' : 'reference-b.png'
    return route.fulfill({ path: path.resolve('tests/ux/fixtures', file), contentType: 'image/png' })
  })
  await page.goto(base + '?receipts=1&backgroundReceipt=1')
  const source = 'canvas-01b', other = 'canvas-02', title = '场馆外景'
  const resultFor = name => ({ id: 'result-' + name, type: 'image', createdAt: 1, url: 'oxlyc-local://asset/native-fixture/images/' + name + '.png' })
  const imageNode = (name, ready) => ({ id: 'same-picture', kind: 'image', title, categoryId: 'scene', position: { x: 120, y: 80 },
    status: ready ? 'success' : 'running', ...(ready && { result: resultFor(name) }) })
  const loadScenes = (activeId, delivered) => page.evaluate(({ scenes, activeId }) => nativeCanvasFixture.loadReceiptCanvases(scenes, activeId), {
    scenes: [{ id: source, name: '01B', nodes: [imageNode('01B', delivered)] }, { id: other, name: '02', nodes: [imageNode('02', true)] }],
    activeId,
  })
  await loadScenes(source, false)
  const ask = '生成 01B 的场馆外景图'
  const finalReply = '场馆外景图已经生成。'
  await page.getByRole('button', { name: '新对话', exact: true }).click()
  await input.fill(ask)
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await page.waitForFunction(() => nativeCanvasAudit.hermesRequests.length === 1)
  const generated = { id: 'image-job', toolName: 'oxlyc_generate', label: '生成图片', startedAt: 1,
    references: [{ projectId: 'native-fixture', canvasId: source, kind: 'node', id: 'same-picture', label: title }] }
  await page.evaluate(({ other, generated }) => {
    nativeCanvasFixture.emitHermes({ type: 'canvas-activity', activity: { ...generated, status: 'running' } })
    nativeCanvasFixture.switchProjectCanvas(other)
  }, { other, generated })
  const otherState = await page.evaluate(() => nativeCanvasFixture.canvasState())
  assert.equal(otherState.canvasId, other)
  assert.equal(otherState.nodes[0].result.id, 'result-02')
  await page.evaluate(({ source, result, generated, finalReply }) => {
    nativeCanvasFixture.finishInactiveImage(source, 'same-picture', result)
    nativeCanvasFixture.emitHermes({ type: 'canvas-activity', activity: { ...generated, status: 'done', finishedAt: 2 } })
    nativeCanvasFixture.finishHermes(finalReply)
  }, { source, result: resultFor('01B'), generated, finalReply })
  const verifyOffscreenResult = async () => {
    const card = page.getByRole('region', { name: '本轮画布结果' }).getByRole('button', { name: /场馆外景/ })
    await card.waitFor()
    assert.match(await card.innerText(), /01B/)
    assert.ok(await card.isEnabled())
    const thumbnail = card.locator('img')
    await thumbnail.waitFor()
    const preview = await thumbnail.evaluate(async img => {
      await img.decode()
      return { path: new URL(img.currentSrc).pathname, width: img.naturalWidth, height: img.naturalHeight }
    })
    assert.equal(preview.path, '/receipt-test/browserLarge/01B.png', 'result cards reuse the 512px asset browser profile')
    assert.ok(preview.width > 1 && preview.height > 1)
    const state = await page.evaluate(() => nativeCanvasFixture.canvasState())
    assert.equal(state.canvasId, other, 'receiving or displaying a receipt must leave the visible canvas in place')
    assert.deepEqual(state.selected, [])
    assert.equal(state.nodes[0].result.id, 'result-02')
    await card.click()
    await page.waitForFunction(id => nativeCanvasFixture.canvasState().canvasId === id
      && nativeCanvasFixture.canvasState().selected[0] === 'same-picture', source)
    assert.equal(await page.evaluate(() => nativeCanvasFixture.canvasState().nodes[0].result.id), 'result-01B')
  }
  await page.getByText(finalReply, { exact: true }).waitFor()
  await verifyOffscreenResult()
  // Restore an older chat that recorded only canvasReferences, without its per-tool activity.
  await page.getByRole('button', { name: '新对话', exact: true }).click()
  await page.waitForFunction(reply => {
    const store = JSON.parse(sessionStorage.getItem('receipt-conversations') || '{}')
    const area = store.roles?.['canvas-assistant']?.generation
    return area?.threads.some(thread => thread.id !== area.activeId && thread.messages.some(message => message.content === reply))
  }, finalReply)
  await page.evaluate(reply => {
    const conversations = JSON.parse(sessionStorage.getItem('receipt-conversations'))
    const msg = conversations.roles['canvas-assistant'].generation.threads.flatMap(thread => thread.messages).find(item => item.content === reply)
    if (!msg.canvasReferences?.length) throw Error('测试历史缺少画布结果引用')
    delete msg.canvasActivity
    sessionStorage.setItem('receipt-conversations', JSON.stringify(conversations))
  }, finalReply)
  await page.reload()
  await loadScenes(other, true)
  await page.getByRole('button', { name: '会话历史', exact: true }).click()
  await page.getByRole('dialog', { name: '会话历史' }).getByRole('button', { name: ask, exact: true }).click()
  await verifyOffscreenResult()
  console.log('PASS · 01B 普通图片在 02 收到与历史重开均显示来源和真实预览，仅点击才返回原节点')
})
