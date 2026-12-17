// node tests/ux/canvas-pet-handoff.e2e.mjs — real pointer capture, chat, and canvas store. Only the desktop bridge is mocked.
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-pet-handoff', async (page, { base, output }) => {
  page.setDefaultTimeout(8000)
  await page.setViewportSize({ width: 1360, height: 840 })
  const originals = []
  await page.route(/\/(?:image|thumbnail)\/\d\.png$/, route => {
    const url = route.request().url()
    if (url.includes('/image/')) originals.push(url)
    return route.fulfill({
      path: path.resolve('resources/onboarding-demo', url.endsWith('/0.png') ? 'shot-2.jpg' : 'shot-3.jpg'),
      contentType: 'image/jpeg',
    })
  })
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc.canvas-pet.v1', 'true')
    localStorage.setItem('oxlyc:canvas:composer-pinned', 'false')
  })
  const pet = page.locator('[data-canvas-pet]')
  const chat = page.locator('[data-pet-chat]')
  const held = page.locator('[data-pet-held]')
  const shot = page.locator('.generation-canvas-v2-node[data-node-id="shot-1"]')
  const button = name => page.getByRole('button', { name, exact: true })
  const input = page.getByRole('textbox', { name: '画布助手输入' })
  const close = button('收起助手')
  const open = async (theme, reducedMotion) => {
    await page.emulateMedia({ reducedMotion })
    await page.goto(base + '?handoff&theme=' + theme)
    await page.locator('[data-viewport-ready="true"]').waitFor()
    await shot.locator('img[src$="/thumbnail/1.png"]').first().evaluate(el => el.decode())
    await pet.waitFor()
  }
  const photo = name => page.screenshot({ path: path.join(output, name + '.png') })
  const pose = name => page.locator(`[data-canvas-pet][data-pet-pose="${name}"]`).waitFor()
  const consistentSize = async () => assert.ok(await pet.evaluate(el =>
    ['.pet-character', '.canvas-pet-sprite'].every(selector => {
      const sprite = el.querySelector(selector)
      return sprite?.offsetWidth === el.offsetWidth && sprite.offsetHeight === el.offsetHeight
    })), 'The drawing and the photo in her hands share the walking hit box')
  const graph = () => page.evaluate(() => {
    const { nodes, edges, groups, canUndo, canRedo } = window.petTest.snapshot()
    return { nodes: nodes.map(n => [n.id, n.position, n.size, n.result]), edges, groups, canUndo, canRedo }
  })
  const checkCalls = async count => assert.deepEqual(await page.evaluate(() => {
    const { requests, generated, cancelled } = window.petTest
    return [requests.length, generated, cancelled]
  }), [count, 0, 0])
  const center = async el => {
    const r = await el.boundingBox()
    return [r.x + r.width / 2, r.y + r.height / 2]
  }
  const handOver = async cancel => {
    await page.mouse.move(...await center(shot))
    await page.mouse.down()
    const [x, y] = await center(pet)
    await page.mouse.move(x, y + 10, { steps: 15 })
    await page.locator('.generation-canvas-v2__stage[data-dragging="true"]').waitFor()
    await pose('brace')
    await consistentSize()
    assert.equal(await chat.count(), 0, 'Only release should open chat')
    if (cancel) await page.keyboard.press('Escape')
    await page.mouse.up()
    await page.locator('.generation-canvas-v2__stage[data-dragging="true"]').waitFor({ state: 'detached' })
  }
  const checkChat = async () => {
    await chat.waitFor()
    await input.waitFor()
    await consistentSize()
    assert.equal(await input.count(), 1)
    await page.waitForFunction(() => document.activeElement?.tagName === 'TEXTAREA')
    const [bubble, actor] = await Promise.all([chat.boundingBox(), pet.boundingBox()])
    const size = page.viewportSize()
    assert.ok(bubble.x >= 0 && bubble.y >= 0 && bubble.x + bubble.width <= size.width + 1 &&
      bubble.y + bubble.height <= size.height + 1, 'The entire chat fits inside the window')
    const dx = Math.max(bubble.x - actor.x - actor.width, actor.x - bubble.x - bubble.width, 0)
    const dy = Math.max(bubble.y - actor.y - actor.height, actor.y - bubble.y - bubble.height, 0)
    assert.ok(Math.hypot(dx, dy) <= 60, 'The chat opens next to the pet')
  }
  const preview = async () => {
    const thumbnail = held.locator('[data-pet-node-preview="shot-1"]')
    await chat.locator('[data-pet-node-preview="shot-1"]').waitFor()
    const media = thumbnail.locator('img:visible, canvas:visible')
    await media.waitFor()
    assert.ok(await media.evaluate(async img => {
      if (img instanceof HTMLImageElement) {
        await img.decode()
        return img.naturalWidth > 1 && img.currentSrc.endsWith('/thumbnail/1.png')
      }
      const { width: w, height: h } = img
      return Math.max(w, h) <= 128 && img.getContext('2d').getImageData(w / 2, h / 2, 1, 1).data[3] > 0
    }), 'A real node thumbnail is painted in her hands')
  }

  await open('dark', 'no-preference')
  const [px, py] = await center(pet)
  await page.mouse.move(px - 18, py - 10)
  await page.mouse.down()
  await page.mouse.move(px - 68, py - 82, { steps: 6 })
  await pose('squish')
  await consistentSize()
  await photo('pinch')
  await page.mouse.up()
  await page.locator('[data-pet-story="rub"]').waitFor()
  assert.equal(await chat.count(), 0, 'Cheek drags should not open the assistant')
  await pet.press('Home')
  await pose('flower')
  // Leave an ordinary edit in redo, so a spurious undo snapshot on handoff cannot go unnoticed.
  const [x, y] = await center(shot)
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x - 60, y - 45, { steps: 9 })
  await page.mouse.up()
  await page.waitForFunction(() => window.petTest.snapshot().canUndo)
  const moved = await graph()
  await page.keyboard.press('Control+z')
  await page.waitForFunction(() => window.petTest.snapshot().canRedo)
  const original = await graph()
  assert.notDeepEqual(moved.nodes, original.nodes)
  await handOver(true)
  assert.equal(await chat.count(), 0)
  assert.deepEqual(await graph(), original, 'Escape cancels the handoff and drag')
  await pet.dblclick()
  await checkChat()
  assert.equal(await held.count(), 0)
  await input.fill('给这个镜头起个名字')
  await photo('double-click')
  await close.click()
  await chat.waitFor({ state: 'hidden' })
  const loaded = originals.length
  await handOver(false)
  await pose('plop')
  await photo('plop')
  await checkChat()
  await preview()
  await pose('proud')
  await photo('caught')
  assert.deepEqual(await graph(), original, 'The graph and the undo/redo stack stay intact')
  assert.equal(originals.length, loaded, 'Holding the preview cannot fetch the full image again')
  assert.equal(await input.inputValue(), '给这个镜头起个名字')
  // A subsequent canvas selection must not silently change the subject in her arms.
  await page.locator('.generation-canvas-v2-node[data-node-id="shot-0"]').click()
  assert.deepEqual(await page.evaluate(() => window.petTest.snapshot().selectedNodeIds), ['shot-0'])
  await preview()
  await checkCalls(0)
  await button('发送').click()
  await page.waitForFunction(() => window.petTest.requests.length === 1)
  const request = await page.evaluate(() => window.petTest.requests[0])
  assert.deepEqual([request.projectId, request.canvasId, request.roleId], ['pet-test', 'garden', 'canvas-assistant'])
  assert.match(request.canvasTurnContext, /"selectedNodeIds":\["shot-1"\]/)
  assert.equal(request.displayPrompt, '给这个镜头起个名字')
  assert.ok(!request.attachments?.length)
  await close.click()
  await page.evaluate(() => window.petTest.finish())
  await pet.dblclick()
  await page.getByText('已收到你的画面描述。', { exact: true }).waitFor()
  await input.fill('下一镜的构图')
  await button('展开画布助手').click()
  await chat.waitFor({ state: 'hidden' })
  await page.getByText('已收到你的画面描述。', { exact: true }).waitFor()
  assert.equal(await input.inputValue(), '下一镜的构图')
  await close.click()
  await pet.waitFor()
  await page.keyboard.press('Control+y')
  await page.waitForFunction(() => !window.petTest.snapshot().canRedo)
  assert.deepEqual((await graph()).nodes, moved.nodes, 'Redo still applies the ordinary edit')
  await checkCalls(1)

  // A split workspace can leave only a thin strip of canvas.
  await page.setViewportSize({ width: 2234, height: 200 })
  await open('light', 'reduce')
  await handOver(false)
  await checkChat()
  const [send, bubble] = await Promise.all([button('发送').boundingBox(), chat.boundingBox()])
  assert.ok(send.y + send.height <= bubble.y + bubble.height, 'Send must fit in a shallow canvas')
  await photo('wide')
  await chat.getByRole('button', { name: '移除引用' }).click()
  await held.waitFor({ state: 'detached' })
  await input.fill('今天聊点别的')
  await button('发送').click()
  await page.waitForFunction(() => window.petTest.requests.length === 1)
  assert.match(await page.evaluate(() => window.petTest.requests[0].canvasTurnContext), /"selectedNodeIds":\[\]/)
  await page.evaluate(() => window.petTest.finish())
  await checkCalls(1)

  await page.setViewportSize({ width: 900, height: 600 })
  await open('light', 'reduce')
  await pet.dblclick()
  await checkChat()
  const orb = page.locator('[data-pet-agent]')
  await orb.click()
  await button('Hermes').waitFor()
  await photo('agents')
  await button('Codex').click()
  await close.click()
  await handOver(false)
  await checkChat()
  await preview()
  await photo('compact')
  await button('反推提示词').waitFor()
  assert.equal(await button('优化提示词').count(), 0, 'A result without a prompt only supports reverse prompting')
  await input.fill('我还要写一段视频提示词')
  await page.mouse.click(100, 130) // Close on blank canvas with an unsent, pinned node.
  await chat.waitFor({ state: 'hidden' })
  await pet.dblclick()
  await checkChat()
  await preview()
  assert.match(await input.inputValue(), /视频提示词/, 'The unsent draft and its target reopen together')
  await checkCalls(0)
  await input.fill('说说这张图的构图')
  await button('发送').click()
  await page.waitForFunction(() => window.petTest.requests.length === 1)
  const native = await page.evaluate(() => window.petTest.requests[0])
  assert.equal(native.agent, 'codex')
  assert.deepEqual(native.selectedNodeIds, ['shot-1'])
  assert.ok(!native.attachments?.length)
  await page.evaluate(() => window.petTest.finish())
  await page.getByText('本机助手已收到。', { exact: true }).waitFor()
  await checkCalls(1)
  console.log('PASS pet drop, Escape, thumbnail reuse, shared draft and reply, undo/redo, compact layout, Hermes and Codex')
})
