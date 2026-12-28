// node tests/ux/canvas-pet-menu.e2e.mjs
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-pet-menu', async (page, { base, output }) => {
  page.setDefaultTimeout(9000)
  await page.setViewportSize({ width: 1536, height: 900 })
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc.canvas-pet.v1', 'true')
    localStorage.setItem('oxlyc.canvas-pet.scale.v1', '1.8')
    localStorage.setItem('oxlyc:canvas:composer-pinned', 'false')
    if (new URLSearchParams(location.search).has('throw')) {
      localStorage.setItem('oxlyc.canvas-pet.handoff.v1', 'throw')
    }
  })
  await page.route(/\/(?:image|thumbnail)\/\d\.png$/, route => route.fulfill({
    path: path.resolve('resources/onboarding-demo', route.request().url().endsWith('/0.png') ? 'shot-2.jpg' : 'shot-3.jpg'),
    contentType: 'image/jpeg',
  }))
  const capture = name => page.screenshot({ path: path.join(output, name + '.png') })
  const pet = page.locator('[data-canvas-pet]')
  const chat = page.locator('[data-pet-chat]')
  const panel = page.locator('.generation-canvas-v2-assistant.canvas-assistant')
  const input = chat.getByRole('textbox', { name: '画布助手输入' })
  const handoff = page.getByRole('menuitem', { name: '交给冉冉', exact: true })
  const wire = page.locator('canvas[data-pet-wire]:not([hidden])')
  const ribbon = page.locator('canvas[data-pet-script-effects~="ribbon"]:not([hidden])')
  const node = id => page.locator('.generation-canvas-v2-node[data-node-id="' + id + '"]')
  const graph = () => page.evaluate(() => {
    const { nodes, edges, groups, selectedNodeIds, canUndo, canRedo } = window.petTest.snapshot()
    return { nodes: nodes.map(n => [n.id, n.position, n.size, n.result, n.prompt]), edges, groups, selectedNodeIds, canUndo, canRedo }
  })
  const start = async (mode = '', reducedMotion = 'no-preference') => {
    await page.emulateMedia({ reducedMotion })
    await page.goto(base + '?handoff' + mode)
    await page.locator('[data-viewport-ready=true]').waitFor()
    await pet.waitFor()
    await node('shot-1').locator('img[src$="/thumbnail/1.png"]').first().evaluate(img => img.decode())
    return graph()
  }
  const begin = async id => {
    const handle = node(id).locator('.generation-canvas-v2-node__magnetic-handle[data-side="right"], .generation-canvas-v2-node__handle--output')
    await handle.hover()
    const box = await handle.boundingBox()
    await page.mouse.down()
    await page.mouse.move(box.x + 40, box.y, { steps: 4 })
    await page.locator('.generation-canvas-v2__stage[data-connecting=true]').waitFor()
  }
  const openMenu = async (id = 'shot-1') => {
    await begin(id)
    await page.mouse.move(id === 'shot-1' ? 1010 : 550, id === 'shot-1' ? 325 : 145, { steps: 10 })
    await page.mouse.up()
    await handoff.waitFor()
    assert.equal(await page.getByRole('menuitem', { name: '交给画布助手', exact: true }).count(), 0)
    assert.equal(await chat.count(), 0, 'Opening the menu has no side effects')
  }
  const assertDraft = async (id, before, draft = '') => {
    await chat.locator('[data-pet-node-preview="' + id + '"]').waitFor()
    await panel.waitFor({ state: 'hidden' })
    assert.equal(await input.inputValue(), draft)
    assert.equal(await chat.locator('[data-attachment-status]').count(), 0)
    assert.deepEqual(await graph(), before, 'Handoff leaves all node positions, edges, selection and history untouched')
    assert.deepEqual(await page.evaluate(() => [window.petTest.requests.length, window.petTest.generated, window.petTest.cancelled]),
      [0, 0, 0], 'The menu cannot send, generate or interrupt anything')
  }
  const assertWire = async id => {
    await page.locator('[data-canvas-pet][data-pet-linked="' + id + '"]').waitFor()
    await ribbon.waitFor()
    await wire.waitFor()
    await page.waitForFunction(() => {
      const surface = document.querySelector('canvas[data-pet-wire]:not([hidden])')
      return surface?.getContext('2d').getImageData(0, 0, surface.width, surface.height).data.some((v, i) => i % 4 === 3 && v > 100)
    })
    assert.equal(await pet.locator('[data-pet-held]').count(), 0)
  }

  try {
    const before = await start()
    await openMenu()
    await handoff.hover()
    await handoff.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)))
    await capture('menu')
    await handoff.click()
    await assertDraft('shot-1', before)
    await assertWire('shot-1')
    await chat.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)))
    await capture('wire')
    console.log('PASS cold menu targets Ranran and connects the actual node without sending')

    const draft = '保留这条草稿，帮我看看画面的构图。'
    await input.fill(draft)
    await chat.getByRole('button', { name: '展开画布助手', exact: true }).click()
    await panel.locator('[data-pet-node-preview="shot-1"]').waitFor()
    await openMenu('shot-0')
    await handoff.click()
    await assertDraft('shot-0', before, draft)
    await assertWire('shot-0')
    assert.equal(await chat.locator('[data-pet-node-preview="shot-1"]').count(), 0)
    console.log('PASS expanded sidebar returns to Ranran with a replacement node and the same unsent draft')

    await chat.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)))
    await begin('shot-1')
    const box = await input.boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 10 })
    await page.mouse.up()
    await assertDraft('shot-1', before, draft)
    await assertWire('shot-1')
    console.log('PASS dropping directly onto the floating composer stays in Ranran’s window')

    const original = await start('&throw&persistChat')
    await openMenu()
    // Sample the real animation synchronously when the miniature mounts. A
    // delayed screenshot on a busy machine cannot invalidate its trajectory.
    await pet.evaluate(actor => {
      const observer = new MutationObserver(() => {
        const print = actor.querySelector('[data-pet-flight]')
        const animation = print?.getAnimations().find(a => a.animationName === 'pet-menu-toss')
        if (!animation) return
        observer.disconnect()
        const duration = animation.effect.getComputedTiming().duration
        animation.pause()
        const at = t => {
          animation.currentTime = duration * t
          const box = print.getBoundingClientRect()
          return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
        }
        const { x, y, width, height } = actor.getBoundingClientRect()
        window.petTest.throw = { id: print.dataset.petHeld, start: at(0), end: at(1), arc: at(.5), x, y, width, height }
      })
      observer.observe(actor, { subtree: true, childList: true, attributes: true })
    })
    await handoff.click()
    await page.waitForFunction(() => window.petTest.throw)
    await chat.evaluate(el => el.getAnimations().forEach(animation => animation.finish()))
    await capture('throw')
    const flight = await page.evaluate(() => window.petTest.throw)
    const { start: a, end: b, arc, x, y, width, height } = flight
    const source = await node('shot-1').boundingBox()
    assert.equal(flight.id, 'shot-1')
    assert.ok(a.x >= source.x - 15 && a.x <= source.x + source.width + 15 &&
      a.y >= source.y - 15 && a.y <= source.y + source.height + 15, 'Flight starts at the source node')
    assert.ok(arc.x > a.x && arc.x < b.x && arc.y < (a.y + b.y) / 2, 'The thumbnail follows an arc')
    assert.ok(Math.hypot(b.x - x - width * 155 / 308, b.y - y - height * 183.5 / 308) < 3,
      'The thumbnail lands in the illustrated hands')
    await pet.locator('[data-pet-flight]').evaluateAll(elements => elements.forEach(el => el.getAnimations().forEach(a => a.play())))
    await pet.locator('[data-pet-held="shot-1"]:not([data-pet-flight])').waitFor()
    await capture('caught')
    await assertDraft('shot-1', original)
    assert.equal(await page.evaluate(() => localStorage.getItem('oxlyc.canvas-pet.catch.v1')), null,
      'A purely decorative throw cannot change the catch practice counter')
    assert.equal(await ribbon.count() + await wire.count(), 0, 'Throw mode has no persistent antenna')
    console.log('PASS throw animation starts at the source and lands in Ranran’s hands without moving the node')

    await page.waitForFunction(() => sessionStorage.getItem('pet-chat')?.includes('"petMenu":true'))
    await page.reload()
    await page.locator('[data-viewport-ready=true]').waitFor()
    await page.locator('[data-canvas-pet][data-pet-linked="shot-1"]').waitFor()
    assert.equal(await chat.count() + await pet.locator('[data-pet-held]').count() + await wire.count() + await ribbon.count(), 0)
    await pet.press('Enter')
    await assertDraft('shot-1', original)
    assert.equal(await pet.locator('[data-pet-flight]').count(), 0)
    console.log('PASS reopening a canvas retains the reference without replaying the toss or opening a chat')

    const reduced = await start('&throw', 'reduce')
    await openMenu()
    await pet.evaluate(actor => {
      new MutationObserver(() => {
        if (actor.querySelector('[data-pet-flight]')) window.petTest.flew = true
      }).observe(actor, { childList: true, subtree: true, attributeFilter: ['data-pet-flight'] })
    })
    await handoff.click()
    await assertDraft('shot-1', reduced)
    assert.equal(await page.evaluate(() => !!window.petTest.flew), false)
    assert.equal(await ribbon.count() + await wire.count(), 0)
    await input.fill(draft)
    await chat.getByRole('button', { name: '发送', exact: true }).click()
    await page.waitForFunction(() => window.petTest.requests.length === 1)
    const request = await page.evaluate(() => window.petTest.requests[0])
    assert.equal(request.displayPrompt, draft)
    assert.ok(!request.attachments?.length)
    assert.match(request.canvasTurnContext, /"selectedNodeIds":\["shot-1"\]/)
    console.log('PASS reduced motion keeps the node reference and bypasses the flight')
  } catch (error) {
    await capture('failed')
    throw error
  }
})
