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
  await page.evaluate(({ activity, refs }) => {
    nativeCanvasFixture.emit({ type: 'canvas-activity', activity: { ...activity, status: 'done', finishedAt: 2, references: refs } })
    nativeCanvasFixture.emit({ type: 'result', result: { text: '角色资料已整理到 第一批人物。清单：`人物物料清单.md`；图片：云朵角色卡.png。' } })
  }, { activity, refs })
  const results = page.getByRole('region', { name: '本轮画布结果' })
  await results.waitFor()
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
  console.log('PASS canvas result UI: real receipt cards, default collapse, stable inline references, renamed/deleted targets, group reveal/select/viewport, saved history, narrow layout')
})
