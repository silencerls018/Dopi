// node tests/ux/canvas-assistant-scroll.e2e.mjs
/* global document, window, location, requestAnimationFrame */
import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-assistant-scroll', async (page, { base }) => {
  page.setDefaultTimeout(8000)
  await page.addInitScript(() => {
    const native = new URLSearchParams(location.search).has('native')
    localStorage.setItem('oxlyc.canvas-pet.v1', String(native))
    const key = 'oxlyc:canvas-assistant:v1:' + JSON.stringify(['pet-test', 'garden'])
    if (native) localStorage.setItem(key, JSON.stringify({
      mode: 'native', agent: 'workbuddy', modelsByAgent: { workbuddy: 'local-test' },
    }))
    else localStorage.removeItem(key)
  })
  const pet = page.locator('[data-canvas-pet]')
  const launcher = page.locator('.generation-canvas-v2-assistant__launcher')
  const messages = page.locator('.canvas-assistant__messages')
  const input = page.getByRole('textbox', { name: '画布助手输入' })
  const button = name => page.getByRole('button', { name, exact: true })
  const latest = button('回到最新消息')
  // Do not click or focus the last paragraph. Playwright would scroll it into view.
  const position = () => messages.evaluate(async el => {
    await document.fonts.ready
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    return { top: el.scrollTop, gap: el.scrollHeight - el.clientHeight - el.scrollTop, height: el.clientHeight }
  })
  const checkBottom = async step => {
    const pos = await position()
    assert.ok(pos.top > 200 && Math.abs(pos.gap) <= 1, step + ' ' + JSON.stringify(pos))
    assert.equal(await latest.count(), 0, step)
    return pos
  }
  const readHistory = async () => {
    await messages.hover()
    await page.mouse.wheel(0, -500)
    await latest.waitFor()
    return (await position()).top
  }
  const send = async (text, n) => {
    await input.fill(text)
    await button('发送').click()
    await page.waitForFunction(n => window.petTest.requests.length === n, n)
  }
  const long = Array.from({ length: 48 }, (_, i) => '镜头 ' + (i + 1) + '，站台上亮着灯。').join('\n\n')
  for (const native of [false, true]) {
    const open = () => native ? pet.dblclick() : launcher.click()
    await page.goto(base + '?persistChat' + (native ? '&native' : ''))
    await page.locator('[data-viewport-ready="true"]').waitFor()
    await open()
    await send('写一组分镜', 1)
    await page.evaluate(text => window.petTest.finish(text), long)
    await messages.getByText('镜头 48，站台上亮着灯。', { exact: true }).waitFor()
    await checkBottom('long reply')
    await readHistory()
    await button('收起助手').click()
    await messages.waitFor({ state: 'detached' })
    await open()
    await checkBottom('reopen after reading history')
    if (native) {
      await button('展开画布助手').click()
      await page.locator('.generation-canvas-v2-assistant.canvas-assistant').waitFor()
      await checkBottom('expand from pet')
    }
    const before = await position()
    await page.setViewportSize({ width: 1100, height: 580 })
    const after = await checkBottom('shorter viewport')
    assert.ok(after.height < before.height)
    await readHistory()
    await send('继续写', 2)
    await button('停止回复').waitFor()
    await checkBottom('explicit send while reading')
    await input.fill('写完后再总结')
    await button('发送').click()
    await page.getByRole('region', { name: '排队消息' }).waitFor()
    await checkBottom('queue shrinks the list')
    const reading = await readHistory()
    await page.evaluate(text => window.petTest.emit({ type: 'content-delta', delta: text }), long)
    await messages.getByText('镜头 48，站台上亮着灯。', { exact: true }).nth(1).waitFor()
    assert.equal((await position()).top, reading, 'streaming must not interrupt reading')
    await page.evaluate(text => window.petTest.finish(text), long)
    await page.waitForFunction(() => window.petTest.requests.length === 3)
    assert.equal((await position()).top, reading, 'automatic queue delivery must not interrupt reading')
    await page.evaluate(() => window.petTest.finish('最后一镜。'))
    await messages.getByText('最后一镜。', { exact: true }).waitFor()
    assert.equal((await position()).top, reading, 'late reply must not interrupt reading')
    await latest.click()
    await checkBottom('return to latest')
    await page.waitForFunction(() => sessionStorage.getItem('pet-chat')?.includes('最后一镜。'))
    await button('新对话').click()
    await messages.getByText('最后一镜。', { exact: true }).waitFor({ state: 'detached' })
    await button('会话历史').click()
    await button('写一组分镜').click()
    await messages.getByText('最后一镜。', { exact: true }).waitFor()
    await checkBottom('return to conversation')
    await page.setViewportSize({ width: 1100, height: 800 })
    await page.reload()
    await page.locator('[data-viewport-ready="true"]').waitFor()
    await open()
    await messages.getByText('最后一镜。', { exact: true }).waitFor()
    await checkBottom('saved conversation')
    await page.evaluate(() => sessionStorage.removeItem('pet-chat'))
    console.log('PASS', native ? 'native pet and full panel' : 'Hermes panel', 'reopen, resize, reading, queue, switch and reload')
  }
})
