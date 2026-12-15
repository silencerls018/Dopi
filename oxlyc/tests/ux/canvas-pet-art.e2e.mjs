// node tests/ux/canvas-pet-art.e2e.mjs — the real canvas, composers and runner, with an offline desktop bridge.
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-pet-art', async (page, { base, output }) => {
  page.setDefaultTimeout(10000)
  await page.setViewportSize({ width: 1360, height: 840 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin !== base) return route.abort()
    const shot = { '/image/0.png': 'shot-2.jpg', '/image/1.png': 'shot-3.jpg', '/image/2.png': 'shot-4.jpg' }[url.pathname]
    if (!shot) return route.continue()
    return route.fulfill({
      path: path.resolve('resources/onboarding-demo', shot),
      contentType: 'image/jpeg',
    })
  })
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc.canvas-pet.v1', 'true')
    localStorage.setItem('oxlyc:canvas:composer-pinned', 'false')
    if (new URLSearchParams(location.search).has('restoreArt')) return
    localStorage.removeItem('oxlyc.canvas-pet.album.v1')
    localStorage.removeItem('oxlyc.canvas-pet.garden.v2')
  })
  const pet = page.locator('[data-canvas-pet]')
  const chat = page.locator('[data-pet-chat]')
  const input = page.getByRole('textbox', { name: '画布助手输入' })
  const mail = page.locator('[data-pet-mail]')
  const letter = page.locator('[data-pet-letter]')
  const write = letter.locator('[data-pet-art-write]')
  const busy = letter.locator('[data-pet-writing]')
  const drawing = letter.locator('[data-pet-drawing="garden"][data-variant="1"]')
  const reopen = async () => {
    await page.locator('[data-viewport-ready="true"]').waitFor()
    await mail.click()
    const album = letter.locator('[data-pet-album]')
    await album.or(drawing).waitFor()
    if (await album.isVisible()) await album.click()
    await drawing.waitFor()
  }
  const card = id => page.locator('.generation-canvas-v2-node[data-node-id="' + id + '"]')
  const capture = name => page.screenshot({ path: path.join(output, name + '.png') })
  const snapshot = () => page.evaluate(() => window.petTest.snapshot())
  const noSpend = async () => assert.deepEqual(await page.evaluate(() => {
    const { generated, runs, grants } = window.petTest
    return [generated, runs.length, grants.length]
  }), [0, 0, 0])
  const draft = '这个聊天草稿不能用于小画'
  const original = '粉色小花系着淡紫蝴蝶结，水彩草地上，雏菊迎着清晨的微风。'
  const open = async native => {
    await page.goto(base + '?artModel')
    await page.locator('[data-viewport-ready="true"]').waitFor()
    await page.waitForFunction(() => window.petTest.snapshot().nodes.every(n => n.meta.imageWidth && n.meta.imageHeight))
    await pet.dblclick()
    await input.waitFor()
    if (native) {
      await page.locator('[data-pet-agent]').click()
      await page.getByRole('button', { name: 'Codex', exact: true }).click()
    }
    await input.fill(draft)
    await page.getByRole('button', { name: '收起助手', exact: true }).click()
    await chat.waitFor({ state: 'hidden' })
    await card('shot-1').click()
    await page.waitForFunction(() => window.petTest.snapshot().selectedNodeIds.includes('shot-1'))
    const before = await snapshot()
    await mail.click()
    await letter.locator('[data-pet-answer="1"]').click()
    await drawing.waitFor()
    assert.equal(await letter.locator('.pet-paper__pages').count(), 0, 'A first gift must not unlock the whole book')
    assert.match(await write.textContent(), native ? /Codex/ : /Hermes/)
    assert.equal(await page.evaluate(() => window.petTest.requests.length), 0)
    await noSpend()
    return before
  }
  const ask = async (count = 1) => {
    await write.click()
    await busy.waitFor()
    await page.waitForFunction(n => window.petTest.requests.length === n, count)
    const request = await page.evaluate(() => window.petTest.requests.at(-1))
    assert.deepEqual([request.projectId, request.canvasId], ['pet-test', 'garden'])
    assert.match(request.prompt || request.message, /淡紫蝴蝶结/)
    assert.doesNotMatch(JSON.stringify(request), /这个聊天草稿|巷口相遇|结伴回家|shot-[01]/)
    assert.ok(!request.attachments?.length && !request.selectedNodeIds?.length)
    await noSpend()
    return request
  }
  const checkPlacement = async before => {
    await letter.waitFor({ state: 'hidden' })
    await page.waitForFunction(() => window.petTest.snapshot().nodes.length === 3)
    const after = await snapshot()
    assert.deepEqual(after.nodes.slice(0, 2), before.nodes)
    assert.deepEqual(after.edges, before.edges)
    const created = after.nodes[2]
    assert.deepEqual(after.selectedNodeIds, [created.id])
    assert.deepEqual([created.kind, created.categoryId, created.prompt, created.meta.generationVariantCount],
      ['image', 'shots', original, 1])
    assert.ok(!created.references?.length && !created.result)
    await noSpend()
    return created.id
  }
  const checkDraft = async () => {
    await pet.dblclick()
    await input.waitFor()
    assert.equal(await input.inputValue(), draft)
  }

  const initial = await open(false)
  await capture('invitation')
  const hermes = await ask()
  assert.equal(hermes.roleId, 'canvas-assistant')
  assert.equal(hermes.canvasTextApi?.modelKey, 'hermes')
  assert.match(hermes.sessionKey, /drama-draft-/)
  assert.deepEqual(await snapshot(), initial)
  await capture('writing')
  await page.evaluate(prompt => window.petTest.finish(prompt), original)
  const created = await checkPlacement(initial)
  const node = card(created)
  const editor = node.locator('.ProseMirror')
  const generate = node.locator('[data-inline-generate]')
  await generate.waitFor()
  await capture('draft')
  const finalPrompt = original + ' 一只小蝴蝶在花瓣上打盹。'
  await editor.click()
  await page.keyboard.press('Control+a')
  await page.keyboard.insertText(finalPrompt)
  await page.waitForFunction(prompt => window.petTest.snapshot().nodes[2].prompt === prompt, finalPrompt)
  await noSpend()
  await generate.click()
  await page.waitForFunction(() => window.petTest.snapshot().nodes[2].status === 'success')
  const delivery = await page.evaluate(() => {
    const { runs, grants, generated, snapshot } = window.petTest
    return { runs, grants, generated, snapshot: snapshot() }
  })
  assert.deepEqual(delivery.grants.map(grant => grant.nodeIds), [[created]])
  assert.deepEqual([delivery.generated, delivery.runs.length], [1, 1])
  const { vendor, request } = delivery.runs[0]
  assert.deepEqual([vendor, request.kind, request.prompt, request.extras.nodeId, request.extras.modelKey],
    ['fixture', 'text_to_image', finalPrompt, created, 'pet-imager'])
  assert.equal(delivery.snapshot.nodes[2].result.url, '/image/2.png')
  assert.deepEqual(delivery.snapshot.nodes.slice(0, 2), initial.nodes)
  await reopen()
  const illustration = letter.locator('[data-pet-art-node]')
  assert.equal(await illustration.getAttribute('data-pet-art-node'), created)
  const pin = letter.locator('[data-pet-art-pin]')
  const print = letter.locator('[data-pet-art-print]')
  const links = () => page.evaluate(() => Object.entries(localStorage).filter(([key]) =>
    key.startsWith('oxlyc.canvas-pet.illustration.v1:')))
  assert.equal(await print.count(), 0)
  assert.deepEqual(await links(), [], 'Only a deliberate click can keep a link')
  await capture('pin-invitation')
  await pin.click()
  await print.waitFor()
  await print.locator('canvas:not([hidden])').waitFor()
  const version = await print.getAttribute('data-pet-art-print')
  assert.equal(await pin.getAttribute('aria-pressed'), 'true')
  const [linked] = await links()
  assert.deepEqual(JSON.parse(linked[1]), { nodeId: created, version })
  assert.doesNotMatch(linked[1], /image\/2|这个聊天|淡紫蝴蝶结|pet-result/)
  await capture('pinned')
  await illustration.click()
  await letter.waitFor({ state: 'hidden' })
  assert.equal((await snapshot()).nodes.length, 3)
  assert.deepEqual(await page.evaluate(() => {
    const { requests, runs, grants } = window.petTest
    return [requests.length, runs.length, grants.length]
  }), [1, 1, 1], 'Revisiting an illustration should not regenerate it')
  await checkDraft()

  // Restart with exactly the same graph, then switch to another canvas
  // holding identical nodes. The personal sketch is global, the print is not.
  const restore = async (saved, canvasId = 'garden') => {
    await page.evaluate(({ saved, canvasId }) => window.petTest.restoreArt(saved, canvasId), { saved, canvasId })
    await card(created).waitFor()
    // The mailbox relocates after graph restore. Let the viewport and
    // debounced obstacle passes finish before interacting with it.
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(480)
  }
  await page.goto(base + '?artModel&restoreArt')
  await page.locator('[data-viewport-ready="true"]').waitFor()
  await restore(delivery.snapshot)
  await reopen()
  assert.equal(await print.getAttribute('data-pet-art-print'), version)
  const beforeUnpin = await snapshot()
  await pin.click()
  assert.equal(await print.count(), 0)
  assert.deepEqual(await links(), [])
  assert.deepEqual(await snapshot(), beforeUnpin)
  await pin.click()
  assert.equal(await print.getAttribute('data-pet-art-print'), version)
  await page.keyboard.press('Escape')
  await restore(delivery.snapshot, 'station')
  await reopen()
  assert.equal(await print.count(), 0)
  assert.equal(await illustration.count(), 0)
  await write.waitFor()
  await page.keyboard.press('Escape')
  await restore(delivery.snapshot)
  await page.evaluate(id => { window.petTest.start(id); window.petTest.finishNode(id, '/image/1.png') }, created)
  await reopen()
  assert.equal(await print.getAttribute('data-pet-art-print'), version)
  assert.match(await illustration.textContent(), /节点历史/)
  const replacement = await snapshot()
  assert.equal(replacement.nodes[2].result.url, '/image/1.png')
  await page.keyboard.press('Escape')
  replacement.nodes[2].history = []
  await restore(replacement)
  await reopen()
  assert.equal(await print.count(), 0, 'Losing an old version must not switch the picture')
  assert.match(await letter.textContent(), /找不到夹进来的那一版/)
  const beforeRemoval = await snapshot()
  await pin.click()
  assert.deepEqual(await links(), [])
  assert.deepEqual(await snapshot(), beforeRemoval)
  assert.equal(await page.evaluate(() => window.petTest.requests.length), 0)
  await noSpend()

  // The album remains usable on clean installs without an active writing model.
  const unconfigured = await open(false)
  await page.evaluate(() => { window.oxlycDesktop.roleProfiles.canvasTextApi = async () => ({ choices: [] }) })
  await write.click()
  await letter.getByRole('alert').filter({ hasText: '可用的 Hermes 模型' }).waitFor()
  await drawing.waitFor()
  assert.equal(await page.evaluate(() => window.petTest.requests.length), 0)
  assert.deepEqual(await snapshot(), unconfigured)
  await noSpend()

  // A cancelled writer may finish after its replacement. Never apply that first reply.
  const previous = await open(true)
  const native = await ask()
  assert.deepEqual([native.agent, native.model, native.skillIds], ['codex', 'local-test', []])
  assert.match(native.threadId, /^drama-draft-/)
  await page.evaluate(() => { window.cancelledReply = window.petTest.finish })
  await busy.getByRole('button', { name: '停笔' }).click()
  await page.waitForFunction(() => window.petTest.cancelled === 1)
  const second = await ask(2)
  assert.notEqual(second.threadId, native.threadId)
  await page.evaluate(() => window.cancelledReply('这份已经取消的提示词不能落到画布'))
  await busy.waitFor()
  assert.deepEqual(await snapshot(), previous)
  await page.keyboard.press('Escape')
  await letter.waitFor({ state: 'hidden' })
  await page.evaluate(prompt => window.petTest.finish(prompt), original)
  await page.locator('[data-pet-mail]:not([data-writing])').waitFor()
  assert.deepEqual(await snapshot(), previous)
  await reopen()
  assert.match(await write.textContent(), /放到画布/)
  await capture('parked')
  await write.click()
  await checkPlacement(previous)
  assert.equal(await page.evaluate(() => window.petTest.requests.length), 2, 'Reclaiming a draft must not write again')
  await checkDraft()
  console.log('PASS gift, isolated drafts, cancellation, parked prompt, single spend, pinned version, reload, canvas isolation, replacement and unpin')
})
