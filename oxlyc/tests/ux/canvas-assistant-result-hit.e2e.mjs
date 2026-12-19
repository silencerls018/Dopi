// node tests/ux/canvas-assistant-result-hit.e2e.mjs
/* global window, document, location, requestAnimationFrame */
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-assistant-result-hit', async (page, { base, output }) => {
  page.setDefaultTimeout(8000)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => {
    const params = new URLSearchParams(location.search)
    localStorage.setItem('oxlyc.canvas-pet.v1', String(!params.has('plain')))
    const prefs = 'oxlyc:canvas-assistant:v1:' + JSON.stringify(['pet-test', 'garden'])
    if (params.has('native')) localStorage.setItem(prefs,
      JSON.stringify({ mode: 'native', agent: 'workbuddy', modelsByAgent: { workbuddy: 'local-test' } }))
    else localStorage.removeItem(prefs)
    window.locations = []
    window.addEventListener('oxlyc-focus-generation-reference', e => window.locations.push(e.detail.id))
  })
  await page.route('**/image/*.png', route => route.fulfill({
    path: path.resolve('resources/onboarding-demo/shot-2.jpg'), contentType: 'image/jpeg',
  }))
  const pet = page.locator('[data-canvas-pet]')
  const chat = page.locator('[data-pet-chat]')
  const reply = page.locator('[data-pet-reply]')
  const full = page.locator('.generation-canvas-v2-assistant.canvas-assistant')
  const launcher = page.locator('.generation-canvas-v2-assistant__launcher')
  const button = (panel, name) => panel.getByRole('button', { name, exact: true })
  const image = panel => panel.locator('.canvas-chat__result[data-reference-id="shot-1"] img')
  const send = async (panel, text) => {
    const before = await page.evaluate(() => window.petTest.requests.length)
    await panel.getByRole('textbox', { name: '画布助手输入' }).fill(text)
    await button(panel, '发送').click()
    await page.waitForFunction(n => window.petTest.requests.length > n, before)
  }
  const generate = async (panel, query) => {
    await page.goto(base + query)
    await page.locator('[data-viewport-ready="true"]').waitFor()
    await page.waitForFunction(() => window.petTest.snapshot().nodes.every(n => n.meta.imageWidth && n.meta.imageHeight))
    if (panel === full) await launcher.click()
    else await pet.dblclick()
    await send(panel === full ? full : chat, '生成六张图')
    if (panel === reply) await button(chat, '收起助手').click()
    await page.evaluate(() => {
      // Three rows let the first row scroll behind the title even in a single delivery.
      const data = structuredClone(window.petTest.snapshot())
      for (let i = 2; i < 6; i++) data.nodes.push({ ...data.nodes[0], id: 'shot-' + i,
        title: '镜头 ' + i, position: { x: 400 * i + 500, y: 125 } })
      window.petTest.restoreArt(data)
      const references = data.nodes.map(({ id, title }) => ({ projectId: 'pet-test', canvasId: 'garden', kind: 'node', id, label: title }))
      window.petTest.emit({ type: 'canvas-activity', activity: { id: 'generate', toolName: 'oxlyc_generate',
        label: '生成图片', startedAt: 1, finishedAt: 2, status: 'done', references } })
      window.petTest.finish('画好啦。')
    })
    await panel.locator('.canvas-chat__result').nth(5).waitFor()
    await image(panel).evaluate(img => img.decode())
  }
  const unchanged = async () => {
    const state = await page.evaluate(() => ({ focus: window.locations, selection: window.petTest.snapshot().selectedNodeIds }))
    assert.deepEqual(state, { focus: [], selection: [] })
  }
  // Use physical coordinates. Locator.click() can auto-scroll or retry until the overlap disappears.
  const overlap = async (panel, name, requireOverlap = true) => {
    // Let the header and images settle before scrolling away from the latest reply.
    const hit = await button(panel, name).evaluate(async control => {
      await document.fonts.ready
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const titleButton = control.getBoundingClientRect()
      const body = control.closest('.canvas-assistant, .pet-reply').querySelector('.canvas-assistant__messages, .pet-reply__body')
      // A wrapped header can put the X over either column. A scrollbar may leave only its edge overlapping.
      const images = Array.from(body.querySelectorAll('.canvas-chat__result img'))
      const img = images.find(el => {
        const card = el.getBoundingClientRect()
        return card.right > titleButton.left && card.left < titleButton.right
      }) ?? images[0]
      const rect = img.getBoundingClientRect()
      const left = Math.max(titleButton.left, rect.left)
      const right = Math.min(titleButton.right, rect.right)
      const point = { x: left < right ? (left + right) / 2 : titleButton.x + titleButton.width / 2,
        y: titleButton.y + titleButton.height / 2 }
      body.scrollTop += rect.y + rect.height / 2 - point.y
      await new Promise(resolve => requestAnimationFrame(resolve))
      const r = img.getBoundingClientRect()
      return {
        point,
        overlaps: point.x >= r.left && point.x < r.right && point.y >= r.top && point.y < r.bottom,
        above: point.y < body.getBoundingClientRect().top,
        target: document.elementFromPoint(point.x, point.y)?.closest('button')?.getAttribute('aria-label'),
      }
    })
    assert.ok(hit.above && (!requireOverlap || hit.overlaps), JSON.stringify({ name, hit }))
    assert.equal(hit.target, name)
    return hit.point
  }
  const clickTitle = async (panel, name, next, requireOverlap) => {
    const point = await overlap(panel, name, requireOverlap)
    await page.mouse.click(point.x, point.y)
    await unchanged()
    await panel.waitFor({ state: 'hidden' })
    await next.waitFor()
    await unchanged()
  }
  for (const panel of [chat, reply]) {
    await generate(panel, panel === chat ? '' : '?native&theme=light')
    const close = panel === chat ? '收起助手' : '收起回复'
    await overlap(panel, close)
    await panel.screenshot({ path: path.join(output, panel === chat ? 'chat.png' : 'reply.png') })
    await clickTitle(panel, '展开画布助手', full)
    await button(full, '收起助手').click()
    await pet.waitFor()
    await generate(panel, panel === chat ? '?native' : '')
    await clickTitle(panel, close, pet)
  }

  await generate(full, '?plain')
  await send(full, '描述每张图')
  await page.evaluate(() => window.petTest.finish('画面说明。\n\n'.repeat(36)))
  await full.getByText(/画面说明/).first().waitFor()
  const docks = { ArrowRight: 'right', ArrowLeft: 'left', Home: 'floating', ArrowUp: 'top', ArrowDown: 'bottom' }
  for (const [key, dock] of Object.entries(docks)) {
    await full.locator('[data-assistant-grip]').press(key)
    assert.equal(await page.locator('.workbench-generation').getAttribute('data-assistant-dock'), dock)
    // On horizontal docks the result grid can end before the right edge of the header.
    await clickTitle(full, '收起助手', launcher, dock !== 'top' && dock !== 'bottom')
    await launcher.click()
    await image(full).waitFor()
    assert.ok(await full.locator('.canvas-assistant__messages').evaluate(el =>
      el.scrollTop > 0 && Math.abs(el.scrollHeight - el.clientHeight - el.scrollTop) <= 1),
    'reopen at latest message on ' + dock + ' dock')
  }
  await generate(chat, '?theme=light')
  await image(chat).click()
  await page.waitForFunction(() => window.petTest.snapshot().selectedNodeIds.includes('shot-1'))
  assert.deepEqual(await page.evaluate(() => window.locations), ['shot-1'])
  console.log('PASS assistant title controls over scrolled images, five dock positions and visible image navigation')
})
