// node tests/ux/canvas-pet-connect.e2e.mjs
// Drag real connection handles through the canvas, including the inert pet layer.
import assert from 'node:assert/strict'
import path from 'node:path'
import { require as loadTs } from 'tsx/cjs/api'
import { withProductionFixture } from './productionFixture.mjs'

const { readCanvas } = loadTs('../../electron/capabilityCore/canvasGraph.ts', import.meta.url)
const { canvasReadView } = loadTs('../../electron/capabilityCore/canvasReadView.ts', import.meta.url)

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-pet-connect', async (first, { base, output }) => {
  const context = await first.context().browser().newContext()
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(7000)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc.canvas-pet.v1', 'true')
    localStorage.setItem('oxlyc.connection-style.v1', location.search.includes('theme=light') ? 'circuit' : 'rose')
    localStorage.setItem('oxlyc:canvas:composer-pinned', 'false')
  })
  await page.route(/\/(?:image|thumbnail)\/\d\.png$/, route => route.fulfill({
    path: path.resolve('resources/onboarding-demo', route.request().url().endsWith('/0.png') ? 'shot-2.jpg' : 'shot-3.jpg'),
    contentType: 'image/jpeg',
  }))
  const pet = page.locator('[data-canvas-pet]')
  const chat = page.locator('[data-pet-chat]')
  const wiring = page.locator('[data-pet-layer][data-wiring]')
  const linked = page.locator('[data-canvas-pet][data-pet-linked]')
  const ribbon = page.locator('canvas[data-pet-script-effects~="ribbon"]:not([hidden])')
  const input = chat.getByRole('textbox', { name: '画布助手输入' })
  const close = chat.getByRole('button', { name: '收起助手', exact: true })
  const connecting = page.locator('.generation-canvas-v2__stage[data-connecting=true]')
  const menu = page.locator('.generation-canvas-v2__connection-create-menu')
  const node = id => page.locator(`.generation-canvas-v2-node[data-node-id="${id}"]`)
  const shot = node('shot-1')
  const graph = () => page.evaluate(() => {
    const { nodes, edges, groups, canUndo, canRedo } = window.petTest.snapshot()
    return { nodes: nodes.map(n => [n.id, n.position, n.size, n.result, n.prompt]), edges, groups, canUndo, canRedo }
  })
  const capture = name => page.screenshot({ path: path.join(output, name + '.png') })
  const center = async locator => {
    const box = await locator.boundingBox()
    return [box.x + box.width / 2, box.y + box.height / 2]
  }
  const checkRibbon = async () => {
    await ribbon.waitFor()
    const wire = page.locator('.generation-canvas-v2__canvas > canvas[data-pet-wire]:not([hidden])')
    await wire.waitFor()
    assert.ok(await wire.evaluate(el => {
      const nodes = el.parentElement.querySelector('.generation-canvas-v2__nodes')
      const style = localStorage.getItem('oxlyc.connection-style.v1')
      const pixels = el.getContext('2d').getImageData(0, 0, el.width, el.height).data
      return el.dataset.petWire === style && getComputedStyle(el).pointerEvents === 'none' &&
        Number(getComputedStyle(el).zIndex) < Number(getComputedStyle(nodes).zIndex) &&
        pixels.some((v, i) => i % 4 === 3 && v > 150)
    }), 'The line paints below nodes using the selected theme')
    // Verify that the effects canvas actually paints up to her hair, even
    // with reduced motion. A preview edge in the graph cannot satisfy this.
    assert.ok(await ribbon.evaluate(canvas => {
      const pet = document.querySelector('[data-canvas-pet]').getBoundingClientRect()
      const box = canvas.getBoundingClientRect()
      const sx = canvas.width / box.width, sy = canvas.height / box.height
      const top = canvas.getContext('2d').getImageData(
        (pet.left - box.left) * sx, (pet.top - box.top) * sy, pet.width * sx, pet.height * sy * .4)
      return top.data.some((alpha, i) => i % 4 === 3 && alpha > 150)
    }), 'The ribbon reaches the bow on her head')
    assert.deepEqual(await page.evaluate(() => window.petTest.catches), [], 'Only dragging a whole node triggers a catch')
    assert.equal(await pet.locator('[data-pet-held]').count(), 0)
  }
  const unlinked = async () => {
    await linked.waitFor({ state: 'detached' })
    await ribbon.waitFor({ state: 'hidden' })
    assert.equal(await page.locator('canvas[data-pet-wire]:not([hidden])').count(), 0)
    assert.deepEqual(await page.evaluate(() => window.petTest.catches), [])
  }
  const begin = async (source, side = 'right') => {
    await pet.evaluate(el => {
      if (window.petTest.catches) return
      // Inspect every pose change, so a brief fall before the chat opens
      // cannot escape an assertion that only inspects the final frame.
      const catches = window.petTest.catches = []
      new MutationObserver(() => {
        if (el.querySelector('[data-pet-held]') || ['caught', 'wobble', 'plop'].includes(el.dataset.petPose))
          catches.push(el.dataset.petPose)
      }).observe(el, { subtree: true, childList: true, attributeFilter: ['data-pet-held', 'data-pet-pose'] })
    })
    const handle = source ? source.locator(`.generation-canvas-v2-node__magnetic-handle[data-side="${side}"],
      .generation-canvas-v2-node__handle--${side === 'right' ? 'output' : 'input'}`) : page.locator('[data-selection-connection=right]')
    await handle.hover()
    const [x, y] = await center(handle)
    await page.mouse.down()
    await page.mouse.move(x + (side === 'right' ? 30 : -30), y + 8, { steps: 4 })
    await connecting.waitFor()
  }
  const overPet = async () => {
    await page.mouse.move(...await center(pet), { steps: 12 })
    await wiring.waitFor()
    await checkRibbon()
    assert.equal(await chat.count(), 0, 'Hovering alone cannot hand over a node')
  }
  const finished = async before => {
    await connecting.waitFor({ state: 'detached' })
    await wiring.waitFor({ state: 'detached' })
    assert.equal(await page.evaluate(() => localStorage.getItem('oxlyc.canvas-pet.catch.v1')), null,
      'A wire never advances catch practice')
    assert.equal(await menu.count(), 0, 'Handoff must not also open a creation menu')
    assert.deepEqual(await graph(), before, 'Nodes, edges and undo history stay intact')
    assert.deepEqual(await page.evaluate(() => {
      const { requests, generated, cancelled } = window.petTest
      return [requests.length, generated, cancelled]
    }), [0, 0, 0], 'No request, generation or cancellation until a deliberate action')
  }
  const checkDraft = async id => {
    await chat.locator(`[data-pet-node-preview="${id}"]`).waitFor()
    await linked.waitFor()
    assert.equal(await linked.getAttribute('data-pet-linked'), id)
    await page.locator(`canvas[data-wire-source="${id}"]`).waitFor()
    await page.waitForFunction(() => document.activeElement?.tagName === 'TEXTAREA')
    await chat.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)))
    assert.equal(await input.getAttribute('placeholder'), '系好啦，想让我做什么？')
    await checkRibbon()
  }
  const release = async (id, before) => {
    await page.mouse.up()
    await checkDraft(id)
    await finished(before)
  }

  try {
    await page.goto(base + '?handoff')
    await page.locator('[data-viewport-ready=true]').waitFor()
    await shot.locator('img[src$="/thumbnail/1.png"]').first().evaluate(img => img.decode())
    await pet.waitFor()
    // A real edit in redo catches invisible history writes even when node positions look identical.
    const [x, y] = await center(shot)
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x - 60, y - 45, { steps: 8 })
    await page.mouse.up()
    await page.waitForFunction(() => window.petTest.snapshot().canUndo)
    const moved = await graph()
    await page.keyboard.press('Control+z')
    await page.waitForFunction(() => window.petTest.snapshot().canRedo)
    const before = await graph()
    assert.notDeepEqual(moved.nodes, before.nodes)
    await begin(shot)
    await overPet()
    await page.mouse.move(1100, 240, { steps: 6 })
    await wiring.waitFor({ state: 'detached' })
    await unlinked()
    await overPet()
    await page.keyboard.press('Escape')
    await page.mouse.up()
    await finished(before)
    await unlinked()
    assert.equal(await chat.count(), 0)
    console.log('PASS connection hover, leave, re-enter and Escape')

    await begin(shot)
    await overPet()
    await capture('wiring')
    await release('shot-1', before)
    const preview = chat.locator('[data-pet-node-preview="shot-1"]')
    const thumbnail = preview.locator('img:visible, canvas:visible')
    assert.ok(await thumbnail.evaluate(async el => {
      if (el instanceof HTMLImageElement) {
        await el.decode()
        return el.naturalWidth > 1 && el.currentSrc.endsWith('/thumbnail/1.png')
      }
      return el.getContext('2d').getImageData(el.width / 2, el.height / 2, 1, 1).data[3] > 0
    }), 'Only the chat reference contains the actual thumbnail')
    await chat.getByRole('button', { name: '反推提示词', exact: true }).waitFor()
    await capture('image')
    const question = '这个镜头适合叫什么名字？'
    await input.fill(question)
    await close.click()
    await chat.waitFor({ state: 'hidden' })
    await unlinked()
    await pet.dblclick()
    await checkDraft('shot-1')
    assert.equal(await input.inputValue(), question)
    await chat.getByRole('button', { name: '发送', exact: true }).click()
    await page.waitForFunction(() => window.petTest.requests.length === 1)
    const request = await page.evaluate(() => window.petTest.requests[0])
    assert.equal(request.displayPrompt, question)
    assert.match(request.canvasTurnContext, /"selectedNodeIds":\["shot-1"\]/)
    assert.ok(!request.attachments?.length)
    await page.evaluate(() => window.petTest.emit({ type: 'content-delta', delta: '这个镜头' }))
    await chat.getByText('这个镜头', { exact: true }).waitFor()
    await checkRibbon()
    assert.equal(await chat.evaluate(el => el.clientWidth), 390, 'A wire must not narrow the chat')
    assert.ok(await chat.evaluate(el => {
      const wire = el.parentElement.querySelector('canvas[data-pet-wire]')
      const box = wire.getBoundingClientRect(), chat = el.getBoundingClientRect()
      const sx = wire.width / box.width, sy = wire.height / box.height
      const pixels = wire.getContext('2d').getImageData(
        (chat.left + 12 - box.left) * sx, (chat.top + 12 - box.top) * sy,
        (chat.width - 24) * sx, (chat.height - 24) * sy).data
      return pixels.some((v, i) => i % 4 === 3 && v > 100) &&
        Number(getComputedStyle(wire).zIndex) < Number(getComputedStyle(el).zIndex)
    }), 'A full-size chat occludes the middle of the link without rerouting it')
    await capture('streaming')
    await close.click()
    await chat.waitFor({ state: 'hidden' })
    // An active task owns the wire even when its editor disappears. A
    // retracting ribbon is still visible briefly, but has no live tug point.
    await page.locator('canvas[data-pet-script-effects~="ribbon"][data-tug-point]').waitFor()
    assert.equal(await linked.getAttribute('data-pet-linked'), 'shot-1')
    await checkRibbon()
    await capture('working')
    // The foreground bow is fixed in screen coordinates. Its wire is inside
    // the scaled graph, and should still meet the chosen port after zooming.
    const stage = page.locator('.generation-canvas-v2__stage')
    const camera = stage.locator('.generation-canvas-v2__canvas')
    const originalWidth = (await camera.boundingBox()).width
    await stage.dispatchEvent('wheel', { ctrlKey: true, deltaY: -54, clientX: 730, clientY: 470 })
    await page.waitForFunction(width => document.querySelector('.generation-canvas-v2__canvas').getBoundingClientRect().width > width * 1.06, originalWidth)
    await page.waitForFunction(() => !document.querySelector('[data-viewport-moving=true]'))
    await checkRibbon()
    assert.ok(await shot.evaluate(el => {
      const wire = document.querySelector('canvas[data-pet-wire]')
      const port = el.getBoundingClientRect()
      const box = wire.getBoundingClientRect()
      const x = (port.right - box.left) * wire.width / box.width
      const y = ((port.top + port.bottom) / 2 - box.top) * wire.height / box.height
      return wire.getContext('2d').getImageData(x, y - 6, 12, 12).data.some((v, i) => i % 4 === 3 && v > 120)
    }), 'The transformed wire is still attached at the right port')
    await capture('zoomed')
    await page.getByRole('button', { name: '隐藏连线', exact: true }).click()
    await ribbon.waitFor({ state: 'hidden' })
    assert.equal(await page.locator('[data-wire-source], [data-theme-frame]').count(), 0)
    assert.equal(await linked.getAttribute('data-pet-linked'), 'shot-1', 'Hiding the wire must not cancel the turn')
    await page.getByRole('button', { name: '显示连线', exact: true }).click()
    await checkRibbon()
    // Switch preferences while the same task owns its wire. Selecting a
    // different theme and disabling flow must leave a complete, static cord.
    const pref = await page.context().newPage()
    await pref.route('**/preferences', route => route.fulfill({ contentType: 'text/html', body: '<title>Preferences</title>' }))
    await pref.goto(base + '/preferences')
    await pref.evaluate(() => {
      localStorage.setItem('oxlyc.connection-flow-style.v1', 'off')
      localStorage.setItem('oxlyc.connection-style.v1', 'kitten')
    })
    await page.bringToFront()
    await page.locator('canvas[data-pet-wire="kitten"][data-wire-source="shot-1"]').waitFor()
    await page.locator('[data-theme-frame="kitten"][data-still="true"]').first().waitFor()
    await checkRibbon()
    await capture('static-kitten')
    await pref.evaluate(() => localStorage.setItem('oxlyc.connection-edition.v1', 'film'))
    const plasma = page.locator('canvas[data-pet-wire="plasmaFilm"][data-wire-source="shot-1"]')
    await plasma.waitFor()
    const frame = await plasma.evaluate(el => el.toDataURL())
    await page.waitForFunction(first => {
      const el = document.querySelector('canvas[data-pet-wire="plasmaFilm"][data-wire-source="shot-1"]')
      return el && !el.hidden && el.toDataURL() !== first
    }, frame, { polling: 170, timeout: 2600 })
    await capture('plasma-to-ranran')
    await pref.evaluate(() => {
      localStorage.setItem('oxlyc.connection-edition.v1', 'cartoon')
      localStorage.setItem('oxlyc.connection-flow-style.v1', 'stream')
    })
    await page.locator('canvas[data-pet-wire="kitten"][data-wire-source="shot-1"]').waitFor()
    await pref.close()
    await page.evaluate(() => window.petTest.finish('这个镜头可以叫「结伴回家」。'))
    const reply = page.locator('[data-pet-reply]')
    await reply.getByText('这个镜头可以叫「结伴回家」。', { exact: true }).waitFor()
    await unlinked()
    await reply.getByRole('button', { name: '收起回复', exact: true }).click()
    await page.keyboard.press('Control+y')
    await page.waitForFunction(() => !window.petTest.snapshot().canRedo)
    assert.deepEqual((await graph()).nodes, moved.nodes)
    console.log('PASS image output port, bow, draft restore, live wire through chat collapse, completion and redo')

    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto(base + '?handoff&theme=light')
    await page.locator('[data-viewport-ready=true]').waitFor()
    await pet.waitFor()
    // Place the selection handle in the gap between the individual magnetic zones.
    await page.evaluate(() => {
      const original = window.petTest.snapshot()
      const nodes = original.nodes.map((n, i) => ({ ...n, position: { x: 260, y: 30 + 410 * i } }))
      window.petTest.restoreArt({ ...original, nodes })
    })
    await node('shot-0').click()
    await shot.click({ modifiers: ['Shift'] })
    const multi = await graph()
    await begin(null)
    await page.mouse.move(...await center(pet), { steps: 10 })
    await page.mouse.up()
    await menu.waitFor()
    assert.equal(await chat.count(), 0, 'A batch cannot silently hand over just the first node')
    await page.keyboard.press('Escape')
    await finished(multi)
    console.log('PASS batch connection keeps its ordinary creation menu')

    await page.evaluate(() => window.petTest.restoreArt({
      nodes: [{ id: 'book', kind: 'text', categoryId: 'shots', title: '潮汐邮局', prompt: '',
        size: { width: 144, height: 160 }, position: { x: 400, y: 180 },
        meta: { source: 'script-file', scriptFormat: 'TXT', fileName: 'script.txt',
          scriptUrl: 'oxlyc-local://asset/pet-test/script.txt', scriptSizeBytes: 128 } }],
      edges: [], groups: [], selectedNodeIds: [],
    }))
    const book = node('book')
    await book.click()
    const saved = await graph()
    await begin(book, 'left')
    await overPet()
    await release('book', saved)
    await chat.getByRole('button', { name: '拆资产', exact: true }).waitFor()
    assert.equal(await chat.locator('[data-pet-node-preview="book"]').innerText(), 'TXT')
    await capture('document')
    await chat.getByRole('button', { name: '移除引用', exact: true }).click()
    await unlinked()
    assert.ok(await input.isVisible(), 'Removing a reference keeps the local chat open')
    assert.equal(await chat.locator('[data-pet-node-preview]').count(), 0)
    await finished(saved)
    console.log('PASS document input port, script actions, reduced motion and ribbon removal')
    await close.click()
    await chat.waitFor({ state: 'hidden' })
    await begin(book, 'right')
    await overPet()
    await release('book', saved)
    await chat.getByRole('button', { name: '读剧本', exact: true }).click()
    await page.waitForFunction(() => window.petTest.requests.length === 1)
    await chat.locator('[data-pet-node-preview="book"]').waitFor({ state: 'detached' })
    await checkRibbon()
    assert.equal(await linked.getAttribute('data-pet-linked'), 'book')
    assert.equal(await page.evaluate(() => window.petTest.requests[0].attachments[0].url), 'oxlyc-local://asset/pet-test/script.txt')
    await page.evaluate(() => window.petTest.finish('这是一段邮局的故事。'))
    await unlinked()
    assert.deepEqual(await graph(), saved)
    assert.deepEqual(errors, [])
    console.log('PASS shortcut consumes the draft but retains the ribbon and original until completion')

    await page.goto(base + '?handoff')
    await page.locator('[data-viewport-ready=true]').waitFor()
    await pet.dblclick()
    await page.locator('[data-pet-agent]').click()
    await page.getByRole('button', { name: 'Codex', exact: true }).click()
    await close.click()
    await chat.waitFor({ state: 'hidden' })
    const body = '高窗漏进星光，落在她的侧脸上。'
    await page.evaluate(text => window.petTest.restoreArt({
      nodes: ['scene', 'other'].map((id, i) => ({ id, kind: 'text', categoryId: 'shots', title: '文本', prompt: '',
        size: { width: 360, height: 240 }, position: { x: 220, y: 120 + 320 * i },
        contentJson: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] } })),
      edges: [], groups: [], selectedNodeIds: [],
    }), body)
    await node('scene').getByText(body, { exact: true }).waitFor()
    const beforeText = await graph()
    await begin(node('scene'))
    await overPet()
    await release('scene', beforeText)
    for (const name of ['拆资产', '拆分镜', '铺图片节点', '铺视频节点'])
      await chat.getByRole('button', { name, exact: true }).waitFor()
    await input.fill('这个节点的正文是什么？')
    await capture('codex-text')
    await chat.getByRole('button', { name: '发送', exact: true }).click()
    await page.waitForFunction(() => window.petTest.requests.length === 1)
    const { turn, snapshot } = await page.evaluate(() => ({
      turn: window.petTest.requests[0], snapshot: window.petTest.snapshot(),
    }))
    assert.equal(turn.agent, 'codex')
    assert.deepEqual(turn.selectedNodeIds, ['scene'])
    assert.ok(!turn.attachments?.length)
    const [nodeId] = turn.selectedNodeIds
    const detail = canvasReadView(readCanvas(snapshot, nodeId), { nodeId }, { nativeOverview: true })
    assert.equal(detail.prompt, body)
    assert.equal(detail.totalCharacters, body.length)
    await page.evaluate(() => {
      window.petTest.emit({ type: 'steer-availability', available: true })
      window.petTest.emit({ type: 'content-delta', delta: '我会保留俯拍构图。' })
    })
    const queue = chat.getByRole('region', { name: '排队消息', exact: true })
    const sendNow = queue.getByRole('button', { name: '立刻发送', exact: true })
    const enqueue = async text => {
      await input.fill(text)
      await chat.getByRole('button', { name: '发送', exact: true }).click()
      await queue.getByText(text).waitFor()
    }
    const supplement = '那个俯拍构图改成双人近景'
    await enqueue(supplement)
    assert.ok(await sendNow.isEnabled(), await sendNow.getAttribute('title'))
    await sendNow.click()
    await queue.waitFor({ state: 'detached' })
    await chat.getByLabel('添加聊天文件').setInputFiles({ name: '修改.txt', mimeType: 'text/plain', buffer: Buffer.from('双人镜头') })
    await enqueue('再看看这个附件')
    await queue.getByText('修改.txt', { exact: true }).waitFor()
    assert.ok(await sendNow.isDisabled())
    assert.match(await sendNow.getAttribute('title'), /附件/)
    await queue.getByRole('button', { name: '删除', exact: true }).click()
    await close.click()
    await chat.waitFor({ state: 'hidden' })
    await begin(node('other'))
    await overPet()
    await page.mouse.up()
    await checkDraft('other')
    await enqueue('帮我看看另一个节点')
    assert.ok(await sendNow.isDisabled())
    assert.match(await sendNow.getAttribute('title'), /节点/)
    assert.deepEqual(await page.evaluate(() => window.petTest.steers), [{ sessionId: turn.requestId, text: supplement }])
    assert.equal(await page.evaluate(() => window.petTest.requests.length), 1)
    await page.evaluate(() => window.petTest.finish('已改成双人近景。'))
    await page.waitForFunction(() => window.petTest.requests.length === 2)
    assert.deepEqual(await page.evaluate(() => window.petTest.requests[1].selectedNodeIds), ['other'])
    await page.evaluate(() => window.petTest.finish())
    await chat.getByText('本机助手已收到。', { exact: true }).waitFor()
    await chat.getByRole('button', { name: '移除引用', exact: true }).click()
    await unlinked()
    assert.deepEqual(await graph(), beforeText)
    assert.deepEqual(errors, [])
    console.log('PASS Codex text wire keeps the visible document readable with a blank writing prompt')
    console.log('PASS Codex steers the same text node once, queues new attachments and sends another node on its own turn')
  } catch (error) {
    await capture('failed')
    throw error
  } finally {
    await context.close()
  }
})
