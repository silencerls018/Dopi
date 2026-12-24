/* global document, window */
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/doubao-node-reconnect.fixture.tsx', 'doubao-node-reconnect', async (page, { base, output }) => {
  page.setDefaultTimeout(5000)
  const card = page.locator('[data-node-id="target"] .generation-node-error')
  const connect = card.getByRole('button', { name: '重启豆包', exact: true })
  const connected = card.getByText('豆包已连接', { exact: true })
  const textBody = card.locator('.generation-node-error__body')
  const retry = card.getByRole('button', { name: '重试', exact: true })
  const state = () => page.evaluate(() => {
    const { calls, read } = window.reconnectFixture
    const { prompt, meta, history, result } = read()
    return { calls, prompt, model: meta.modelKey, history: history.map(row => row.id), result: result?.id }
  })
  for (const [width, height, scenario] of [[410, 231, 'dark'], [320, 180, 'long'], [240, 120, 'compact']]) {
    // The node now measures the actual media, including on error. Provide
    // the intended aspect ratio instead of the shared fixture's 1×1 image.
    const media = /\/(?:image|thumbnail)\/.*\.png$/
    await page.route(media, route => route.fulfill({ contentType: 'image/svg+xml',
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"/>` }))
    await page.goto(base + '/?w=' + width + '&h=' + height + '&' + scenario)
    await connect.waitFor()
    const before = await state()
    assert.deepEqual(before.calls, [], 'Opening the node must not launch Doubao')
    assert.equal(before.history.length, 3)
    const textVisible = await textBody.evaluate(body => {
      const { left, top } = body.getBoundingClientRect()
      return body.contains(document.elementFromPoint(left + 8, top + 8)) && body.scrollHeight <= body.clientHeight + 1
    })
    assert.ok(textVisible, 'The offline message must fit without scrolling or interference from the history count at ' + width)
    if (scenario === 'long') {
      await card.getByRole('button', { name: '技术详情' }).click()
      const raw = card.locator('pre').filter({ hasText: 'fixture-details-' })
      await raw.scrollIntoViewIfNeeded()
      const visible = await raw.evaluate(el => {
        const rect = el.getBoundingClientRect()
        const body = el.closest('.generation-node-error__body')?.getBoundingClientRect() ?? rect
        const y = Math.max(rect.top, body.top)
        return Math.min(rect.bottom, body.bottom) - y >= 16 && el.contains(document.elementFromPoint(rect.left + 10, y + 8))
      })
      assert.ok(visible, 'Long technical details must remain readable without covering the reconnect action')
    }
    await card.screenshot({ path: path.join(output, 'offline-' + width + '.png'), animations: 'disabled' })
    const [outer, body, button, actions] = await Promise.all([
      card, textBody, connect, card.locator('.generation-node-error__actions'),
    ].map(item => item.boundingBox()))
    const geometry = JSON.stringify({ outer, body, button, actions })
    assert.equal(outer.width, width, geometry)
    assert.equal(outer.height, height, geometry)
    assert.ok(body.height >= 16 && body.y + body.height <= button.y + 1, geometry)
    assert.ok(Math.abs(button.x + button.width / 2 - outer.x - outer.width / 2) <= 1, geometry)
    assert.ok(button.y + button.height <= actions.y + 1, geometry)
    assert.ok(actions.y + actions.height <= outer.y + outer.height, geometry)
    // Hit-test without dispatching a chargeable retry. A history overlay can intercept it.
    await retry.click({ trial: true })
    await connect.click()
    await connected.waitFor()
    assert.equal(await card.locator('pre').count(), 0, 'Stale error details must collapse on success')
    assert.deepEqual(await state(), { ...before, calls: [['login', 'doubao'], ['status', 'doubao', true]] })
    await retry.click({ trial: true })
    await card.screenshot({ path: path.join(output, 'connected-' + width + '.png'), animations: 'disabled' })
    await page.unroute(media)
  }

  await page.goto(base + '/?video&failOnce')
  await connect.waitFor()
  const video = await state()
  await connect.click()
  await card.getByText('测试连接失败').waitFor()
  assert.deepEqual(await state(), { ...video, calls: [['login', 'doubao']] })
  await connect.click()
  await connected.waitFor()
  assert.deepEqual(await state(), { ...video, calls: [['login', 'doubao'], ['login', 'doubao'], ['status', 'doubao', true]] })

  const login = ['login', 'doubao']
  const status = ['status', 'doubao', true]
  for (const reason of ['menu', 'switched']) {
    await page.goto(base + '/?video&' + reason)
    const refresh = card.getByRole('button', { name: '刷新模型', exact: true })
    await refresh.waitFor()
    const previous = await state()
    assert.ok(await retry.isDisabled())
    await refresh.click()
    await connected.waitFor()
    assert.deepEqual(await state(), { ...previous, calls: [status] })
    assert.ok(await retry.isEnabled())
  }
  const verify = card.getByRole('button', { name: '重新验证', exact: true })
  const stack = /runtime parameters|<anonymous>|open a chat/i

  // A legacy bridge may discover the renderer before it has runtime parameters.
  // The retry must only read the menu, with no second launch or generation.
  await page.goto(base + '/?warmup')
  await connect.waitFor()
  const cold = await state()
  await connect.click()
  // Hold the second discovery response so the loading checks never race a timer.
  await page.waitForFunction(() => window.reconnectFixture.calls.length === 3)
  await card.getByText('正在等待聊天页和模型加载…', { exact: true }).waitFor()
  assert.doesNotMatch(await textBody.innerText(), stack)
  assert.ok(await retry.isDisabled())
  await page.evaluate(() => window.reconnectFixture.openChat())
  await connected.waitFor()
  assert.doesNotMatch(await textBody.innerText(), stack)
  assert.deepEqual(await state(), { ...cold, calls: [login, status, status] })

  // A new bridge has already waited. Keep the node intact until the user
  // opens the chat page and explicitly rechecks it.
  await page.goto(base + '/?video&waitForChat&dark')
  await connect.waitFor()
  const waiting = await state()
  await connect.click()
  await verify.waitFor()
  assert.match(await textBody.innerText(), /豆包聊天页尚未就绪/)
  assert.match(await textBody.innerText(), /打开豆包聊天页，无需发消息/)
  assert.doesNotMatch(await textBody.innerText(), stack)
  assert.deepEqual(await state(), { ...waiting, calls: [login, status] })
  await card.screenshot({ path: path.join(output, 'waiting-for-chat.png'), animations: 'disabled' })
  await page.evaluate(() => window.reconnectFixture.openChat())
  await verify.click()
  await connected.waitFor()
  assert.deepEqual(await state(), { ...waiting, calls: [login, status, login, status] })

  await page.goto(base + '/?savedRuntime')
  await verify.waitFor()
  assert.doesNotMatch(await textBody.innerText(), stack)
  await card.getByRole('button', { name: '技术详情' }).click()
  assert.match(await card.locator('pre').innerText(), /runtime parameters are not ready.*<anonymous>:13:23/)
  assert.deepEqual((await state()).calls, [])

  await page.goto(base + '/?other')
  await card.waitFor()
  assert.equal(await card.locator('[data-doubao-reconnect]').count(), 0)
  assert.deepEqual((await state()).calls, [])
})
