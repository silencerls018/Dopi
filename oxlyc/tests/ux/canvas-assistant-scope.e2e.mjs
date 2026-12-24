/* global nativeCanvasAudit, nativeCanvasFixture */
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

const previous = '花园舞者'
const current = '剧院舞台'
const edit = '把之前画布上的角色节点提示词改成蓝色'
const independent = '这是一个独立任务，请解释光线'
const labels = { readOnly: '只读当前画布', independent: '独立任务', current: '操作当前画布', previous: '操作上一张' }

await withProductionFixture('tests/ux/canvas-native-assistant.fixture.tsx', 'canvas-assistant-scope', async (page, { base, output }) => {
  page.setDefaultTimeout(8000)
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc.canvas-pet.v1', 'true')
    sessionStorage.setItem('receipt-conversations', JSON.stringify({ v: 3, roles: {} }))
  })
  const panel = page.locator('.canvas-assistant[data-collapsed="false"]')
  const bar = page.locator('.canvas-assistant__scope')
  const input = page.getByRole('textbox', { name: '画布助手输入' })
  const button = name => page.getByRole('button', { name, exact: true })
  const capture = (name, frame = panel) => frame.screenshot({ path: path.join(output, name + '.png'), animations: 'disabled' })
  async function checkScope(kind, currentName = current, previousName = previous) {
    await page.locator('.canvas-assistant__scope[data-scope="' + kind + '"]').waitFor()
    assert.equal(await bar.count(), 1)
    const text = await bar.textContent()
    assert.ok(text.includes('当前') && text.includes(currentName), text)
    if (previousName) assert.ok(text.includes('之前') && text.includes(previousName), text)
    assert.deepEqual(await bar.locator('bdi').allTextContents(), [currentName, previousName || '无'])
    if (labels[kind]) assert.ok(text.includes(text.includes('上轮') ? labels[kind].replace(/^操作/u, '') : labels[kind]), text)
    assert.equal(await bar.locator('button').count(), 0, 'This is information, not an additional control')
    const geometry = await bar.evaluate(element => {
      const outer = element.closest('.canvas-assistant').getBoundingClientRect()
      const inner = element.getBoundingClientRect()
      const composer = element.closest('.canvas-assistant').querySelector('.canvas-assistant__composer').getBoundingClientRect()
      if (inner.height > 36 || inner.bottom > composer.top + 1 || composer.top - inner.bottom > 24) return [inner.height, composer.top - inner.bottom]
      return [inner.left >= outer.left - 1, inner.right <= outer.right + 1, element.scrollWidth <= element.clientWidth + 1]
    })
    assert.deepEqual(geometry, [true, true, true], 'The scope row must fit within the chat panel')
  }
  async function start(theme, width, names) {
    await page.setViewportSize({ width, height: 760 })
    await page.goto(base + '?receipts=1&theme=' + theme)
    await input.waitFor()
    await page.evaluate(names => nativeCanvasFixture.loadReceiptCanvases(names.map((name, index) => ({
      id: ['canvas-one', 'canvas-two'][index], name,
      nodes: [{ id: 'node-' + index, title: ['角色', '舞台'][index], kind: 'image', position: { x: 20, y: 30 } }],
    })), 'canvas-one'), names)
    await checkScope('idle', names[0], '')
    const missing = '请查看上一张画布的节点'
    await input.fill(missing)
    await checkScope('missing', names[0], '')
    assert.match(await bar.textContent(), /待确认画布/u)
    await button('发送').click()
    await panel.getByRole('alert').filter({ hasText: '上一张画布' }).waitFor()
    assert.equal(await input.inputValue(), missing)
    assert.equal(await page.evaluate(() => nativeCanvasAudit.hermesRequests.length + nativeCanvasAudit.requests.length), 0)
    assert.equal(await page.evaluate(() => nativeCanvasAudit.reservations.length), 0)
    await input.fill('')
    assert.equal(await page.evaluate(() => nativeCanvasFixture.switchProjectCanvas('canvas-two')), true)
    await checkScope('idle', names[1], names[0])
    assert.match(await bar.textContent(), /暂无上文/u)
  }
  async function submit(text, kind, count) {
    await input.fill(text)
    await checkScope(kind)
    await button('发送').click()
    await page.waitForFunction(count => nativeCanvasAudit.hermesRequests.length === count, count)
    await checkScope(kind)
    return page.evaluate(() => nativeCanvasAudit.hermesRequests.at(-1))
  }
  async function finish(reply) {
    await page.evaluate(text => nativeCanvasFixture.finishHermes(text), reply)
    await button('停止回复').waitFor({ state: 'hidden' })
  }

  await start('dark', 1120, [previous, current])
  await capture('new-canvas')
  await input.fill('帮我找一下上一张画布的聊天记录')
  await checkScope('independent')
  await button('发送').click()
  await panel.getByText(/请打开原对话/u).waitFor()
  assert.equal(await page.evaluate(() => nativeCanvasAudit.hermesRequests.length), 0)
  await capture('missing-history')
  await input.fill('整理当前画布')
  await checkScope('current')
  await input.fill(edit)
  await checkScope('previous')
  assert.equal(await page.evaluate(() => nativeCanvasAudit.hermesRequests.length), 0)
  const chat = await submit(independent, 'independent', 1)
  assert.equal(chat.assetFeedback, 'independent')
  assert.equal(chat.prompt, independent)
  await capture('independent')
  await finish('逆光能勾勒人物轮廓，柔和的侧光能保留衣料的细节。')
  await page.evaluate(() => nativeCanvasFixture.selectNode('node-1'))
  const active = await submit('请查看当前画布选中节点的内容', 'readOnly', 2)
  assert.equal(active.canvasId, 'canvas-two')
  assert.equal(active.assetFeedback, 'readOnly')
  await capture('current')
  await finish('当前选中的是舞台图片节点。')
  await input.fill('请查看上一张画布的角色节点')
  await checkScope('previous')
  await capture('previous')
  const origin = await submit(edit, 'previous', 3)
  const reservation = await page.evaluate(() => nativeCanvasAudit.reservations.at(-1))
  assert.equal(reservation.canvasId, 'canvas-two')
  assert.equal(reservation.operationCanvasId, 'canvas-one')
  assert.equal(origin.canvasId, 'canvas-two')
  assert.equal(origin.prompt, edit)
  assert.doesNotMatch(JSON.stringify(origin), /node-1/u, 'Current selections must not leak into previous-canvas requests')
  assert.equal(await page.evaluate(() => nativeCanvasFixture.canvasState().canvasId), 'canvas-two')
  await capture('previous-executing')
  await finish('已查看角色节点。')
  await checkScope('previous')
  assert.match(await bar.textContent(), /上轮/u)
  console.log('PASS Hermes · current, previous and independent task labels match the dispatched request')

  await input.fill('')
  await button('收起助手').click()
  await page.locator('[data-canvas-pet]').dblclick()
  const pet = page.locator('[data-pet-chat]')
  await pet.waitFor()
  await input.fill(independent)
  await checkScope('independent')
  await capture('pet-independent', pet)
  console.log('PASS pet · compact chat displays both canvases and independent task without a mode switch')

  const longNames = [previous + ' · 花园中的光影与裙摆细节定稿'.repeat(4), current + ' · 超低机位与逆光效果分镜'.repeat(4)]
  await start('light', 824, longNames)
  const choose = button('选择本机智能体')
  const dialog = page.getByRole('dialog', { name: '选择本机智能体' })
  await choose.click()
  if (!await dialog.isVisible()) await choose.click()
  await dialog.getByRole('button', { name: 'WorkBuddy', exact: true }).click()
  await input.fill(edit)
  await checkScope('previous', longNames[1], longNames[0])
  assert.ok((await panel.boundingBox()).width <= 300)
  const title = await bar.locator('.canvas-scope__line').getAttribute('title')
  assert.ok(longNames.every(name => title.includes(name)), 'Full canvas names remain available on hover')
  await capture('narrow')
  await button('发送').click()
  await page.waitForFunction(() => nativeCanvasAudit.requests.length === 1)
  await checkScope('previous', longNames[1], longNames[0])
  const workbuddy = await page.evaluate(() => nativeCanvasAudit.requests.at(-1))
  assert.equal(workbuddy.agent, 'workbuddy')
  assert.equal(workbuddy.message, edit)
  assert.equal(await page.evaluate(() => nativeCanvasAudit.reservations.at(-1).operationCanvasId), 'canvas-one')
  const reason = '这项操作不支持跨画布，请切回上一张再试。'
  await page.evaluate(message => {
    nativeCanvasFixture.emit({ type: 'canvas-activity', activity: {
      id: 'blocked', toolName: 'oxlyc_set_node_prompt', label: '修改提示词', status: 'error',
      message, blockedByDopi: true, startedAt: 10, finishedAt: 11,
    } })
    nativeCanvasFixture.emit({ type: 'result', result: { text: '未执行修改。' } })
  }, reason)
  await button('停止回复').waitFor({ state: 'hidden' })
  await panel.locator('.canvas-chat__scope-notice').filter({ hasText: reason }).waitFor()
  await capture('blocked')
  assert.equal(await page.evaluate(() => nativeCanvasFixture.switchProjectCanvas('canvas-one')), true)
  await checkScope('idle', longNames[0], longNames[1])
  console.log('PASS WorkBuddy · long canvas names fit in narrow sidebar and reverse navigation updates both labels')
}, { deviceScaleFactor: 2 })
