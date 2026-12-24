// node tests/ux/canvas-pet-work.e2e.mjs — single conversation, three surfaces.
/* global window, document, getComputedStyle, requestAnimationFrame, innerWidth, innerHeight */
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-pet-work', async (page, { base, output }) => {
  page.setDefaultTimeout(12000)
  await page.setViewportSize({ width: 1360, height: 840 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc.canvas-pet.v1', 'true')
    localStorage.setItem('oxlyc:canvas:composer-pinned', 'false')
  })
  await page.route('**/image/*.png', route => route.fulfill({
    path: path.resolve('resources/onboarding-demo', route.request().url().endsWith('/0.png') ? 'shot-2.jpg' : 'shot-3.jpg'),
    contentType: 'image/jpeg',
  }))
  const actor = page.locator('[data-canvas-pet]')
  const chat = page.locator('[data-pet-chat]')
  const reply = page.locator('[data-pet-reply]')
  const choices = page.locator('[data-pet-reply][data-pet-choices]')
  const input = page.getByRole('textbox', { name: '画布助手输入' })
  const phase = name => page.locator(`[data-canvas-pet][data-pet-work="${name}"]`).waitFor()
  const busyPose = () => page.locator('[data-canvas-pet][data-work-action]:not([data-work-action="walk"]) canvas[data-pet-rig="ready"]').waitFor()
  const pose = name => actor.locator(`.canvas-pet-sprite[data-pose="${name}"]`).waitFor()
  const button = (scope, name) => scope.getByRole('button', { name, exact: true })
  const capture = name => page.screenshot({ path: path.join(output, name + '.png') })
  const settle = scope => scope.evaluate(async el => {
    const enter = el.getAnimations({ subtree: true }).filter(a => Number.isFinite(a.effect?.getComputedTiming().endTime))
    await Promise.allSettled(enter.map(a => a.finished))
  })
  const drag = async (start, end) => {
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    await page.mouse.move(end.x, end.y, { steps: 10 })
    await page.mouse.up()
  }
  const checkChoices = async question => {
    await choices.waitFor()
    await settle(choices)
    assert.equal(await chat.count(), 0)
    for (const label of [...question.options.map(o => o.label), '自己补充', '展开画布助手', '收起回复']) {
      const control = button(choices, label)
      await control.waitFor()
      assert.ok(await control.isEnabled(), label)
    }
  }
  const calls = async (expected, stops = 0) => assert.deepEqual(await page.evaluate(() => {
    const { requests, generated, cancelled } = window.petTest
    return [requests.length, generated, cancelled]
  }), [expected, 0, stops])

  await page.goto(base)
  await page.locator('[data-viewport-ready="true"]').waitFor()
  await page.waitForFunction(() => window.petTest.snapshot().nodes.every(n => n.meta.imageWidth && n.meta.imageHeight))
  await actor.dblclick()
  const prompt = '帮我想一个清晨的画面，先让我选风格。'
  const draft = '等会儿再补上第二个镜头。'
  await input.fill(prompt)
  await button(chat, '发送').click()
  await page.waitForFunction(() => window.petTest.requests.length === 1)
  await phase('thinking')
  await input.focus()
  await page.evaluate(() => document.fonts.ready)
  await busyPose()
  const [startingPoint, panel] = await Promise.all([actor.boundingBox(), chat.boundingBox()])
  // Require real displacement and a walking illustration. A stationary pose
  // over a moving button or a moving panel would still break the interaction.
  await page.waitForFunction(origin => {
    const pet = document.querySelector('[data-canvas-pet][data-pet-pose="walk"]')
    const rect = pet?.getBoundingClientRect()
    return pet?.querySelector('.canvas-pet-sprite[data-pose="walk"]') &&
      Math.hypot(rect.x - origin.x, rect.y - origin.y) > 24
  }, startingPoint, { timeout: 18000 })
  const after = await chat.boundingBox()
  assert.ok(Math.abs(panel.x - after.x) <= 1 && Math.abs(panel.y - after.y) <= 1, 'Conversation stays put')
  assert.ok(await input.evaluate(el => el === document.activeElement), 'Walking never steals the composer focus')
  await calls(1)
  await capture('walking')

  const read = { id: 'read', toolName: 'oxlyc_read_chat_attachment', label: '读取聊天附件' }
  await page.evaluate(activity => window.petTest.emit({ type: 'canvas-activity',
    activity: { ...activity, status: 'running', startedAt: Date.now() } }), read)
  await phase('reading')
  await busyPose()
  assert.equal(await actor.getAttribute('data-pet-cue'), 'attachment')
  await capture('reading')
  const partial = '我看完了场景描述，想到了两种风格。'
  await page.evaluate(({ read, partial }) => {
    window.petTest.emit({ type: 'canvas-activity', activity: { ...read, status: 'done', finishedAt: Date.now() } })
    window.petTest.emit({ type: 'content-delta', delta: partial })
  }, { read, partial })
  await phase('writing')
  await chat.getByText(partial, { exact: true }).waitFor()
  await busyPose()
  assert.equal(await actor.getAttribute('data-pet-cue'), null)
  assert.ok(await input.evaluate(el => el === document.activeElement))
  await capture('writing')

  await input.fill(draft)
  await button(chat, '收起助手').click()
  await chat.waitFor({ state: 'hidden' })
  const activity = { id: 'create', toolName: 'oxlyc_generate', label: '生成素材' }
  await page.evaluate(activity => window.petTest.emit({ type: 'canvas-activity',
    activity: { ...activity, status: 'running', startedAt: Date.now() } }), activity)
  await phase('creating')
  await busyPose()
  assert.equal(await actor.getAttribute('data-pet-cue'), 'generate')
  await capture('creating')
  await calls(1)
  const question = { id: 'pick-style', prompt: '清晨的画面要哪种风格？', options: [
    { id: 'mist', label: '薄雾水彩', value: '使用蓝绿色的薄雾水彩风格' },
    { id: 'sun', label: '暖阳胶片', value: '使用金色暖阳的胶片风格' },
    { id: 'snow', label: '冬日素描', value: '使用安静的铅笔素描风格' },
  ] }
  // Place the pointer in open space across the canvas from the current pet.
  // Its starting position varies with the route it took during generation.
  const departure = await actor.boundingBox()
  const pointer = departure.x + departure.width / 2 > 670 ? { x: 250, y: 630 } : { x: 1090, y: 280 }
  await page.mouse.move(pointer.x, pointer.y)
  const ask = (question, activity) => page.evaluate(({ activity, question }) => {
    if (activity) window.petTest.emit({ type: 'canvas-activity', activity: { ...activity, status: 'done' } })
    window.petTest.emit({ type: 'canvas-activity', activity: {
      id: 'ask', kind: 'question', toolName: 'oxlyc_ask_user', label: '等待你的选择', status: 'done', question,
    } })
    window.petTest.finish('选一个喜欢的风格，我就接着画。')
  }, { activity, question })
  await ask(question, activity)
  await phase('waiting')
  await page.waitForFunction(({ departure, pointer }) => {
    const running = document.querySelector('[data-canvas-pet][data-pet-approaching="true"][data-pet-pose="walk"]')
    if (!running) return false
    const rect = running.getBoundingClientRect()
    return Math.hypot(rect.x - departure.x, rect.y - departure.y) > 40 &&
      Math.hypot(rect.x + rect.width / 2 - pointer.x, rect.y + rect.height / 2 - pointer.y) > 170
  }, { departure, pointer })
  assert.equal(await reply.isVisible(), false, 'Choices wait until the pet reaches the pointer')
  const knock = page.locator('[data-pet-knock]')
  await knock.waitFor()
  const arrival = await actor.boundingBox()
  assert.ok(Math.hypot(arrival.x + arrival.width / 2 - pointer.x, arrival.y + arrival.height / 2 - pointer.y) < 130,
    'The pet knocks near the pointer')
  assert.equal(await reply.isVisible(), false, 'Knocking precedes the question')
  for (const index of [0, 1]) {
    await page.waitForFunction(i => {
      const ring = document.querySelectorAll('[data-pet-knock] .pet-knocking i')[i]
      return ring && Number(getComputedStyle(ring).opacity) > .5
    }, index)
    assert.equal(await reply.isVisible(), false, 'Both taps precede the choices')
    await capture(index ? 'knock-again' : 'knock')
  }
  await knock.waitFor({ state: 'hidden' })
  await checkChoices(question)
  await choices.getByText(question.prompt, { exact: true }).waitFor()
  await calls(1)
  const choice = button(choices, question.options[1].label)
  await capture('decision')

  // A question belongs to the character, even when the user moves her.
  const beforeDrag = await actor.boundingBox()
  const beforeChoice = await choice.boundingBox()
  const destination = beforeDrag.x < 680 ? { x: 1110, y: 565 } : { x: 250, y: 610 }
  await drag({ x: beforeDrag.x + beforeDrag.width / 2, y: beforeDrag.y + beforeDrag.height / 2 }, destination)
  await checkChoices(question)
  const afterDrag = await actor.boundingBox()
  const afterChoice = await choice.boundingBox()
  assert.ok(Math.abs(afterDrag.x - beforeDrag.x) > 200, 'The pet remains draggable with a pending decision')
  assert.ok(Math.abs(afterChoice.x - beforeChoice.x) > 100, 'The options follow the pet')
  const zoom = await page.evaluate(() => window.petTest.snapshot().canvasZoom)
  await page.mouse.move(675, 130)
  await page.keyboard.down('Control')
  await page.mouse.wheel(0, 160)
  await page.keyboard.up('Control')
  await page.waitForFunction(zoom => window.petTest.snapshot().canvasZoom < zoom, zoom)
  await checkChoices(question)
  await calls(1)
  await capture('decision-moved')
  await choice.click()
  await page.waitForFunction(() => window.petTest.requests.length === 2)
  const [first, second] = await page.evaluate(() => window.petTest.requests)
  assert.ok(first.sessionKey)
  assert.equal(first.displayPrompt, prompt)
  assert.equal(second.sessionKey, first.sessionKey)
  assert.deepEqual([second.projectId, second.canvasId, second.roleId], ['pet-test', 'garden', 'canvas-assistant'])
  assert.ok(second.prompt.includes(question.prompt) && second.prompt.includes(question.options[1].value))
  assert.ok(!second.prompt.includes(draft), 'Option clicks never submit an unsent draft')
  await choice.waitFor({ state: 'hidden' })
  const final = '定好啦，清晨的金色光线从树叶间落下来。'
  await page.evaluate(text => window.petTest.finish(text), final)
  await reply.getByText(final, { exact: true }).waitFor()
  await pose('beam')
  await settle(reply)
  assert.equal(await chat.count(), 0)
  await calls(2)
  await capture('reply')
  await button(reply, '展开画布助手').click()
  await reply.waitFor({ state: 'hidden' })
  await actor.waitFor({ state: 'hidden' })
  await input.waitFor()
  assert.equal(await input.count(), 1)
  assert.equal(await input.inputValue(), draft)
  assert.equal(await page.getByText(final, { exact: true }).count(), 1)
  await page.getByText('已选择：暖阳胶片', { exact: true }).waitFor()
  await calls(2)

  // Returning from a read reply, then cancelling a streamed turn, must not
  // resurrect the old delivery or accept a delayed event from the provider.
  await button(page, '收起助手').click()
  await actor.waitFor()
  assert.equal(await reply.count(), 0)
  await actor.dblclick()
  assert.equal(await input.inputValue(), draft)
  await button(chat, '发送').click()
  await page.waitForFunction(() => window.petTest.requests.length === 3)
  await page.evaluate(() => window.petTest.emit({ type: 'content-delta', delta: '第二个镜头可以先从' }))
  await phase('writing')
  await button(chat, '停止回复').click()
  await chat.locator('.canvas-chat__stopped').waitFor()
  await button(chat, '收起助手').click()
  await chat.waitFor({ state: 'hidden' })
  const obsolete = '已取消的回复不应投递。'
  await page.evaluate(text => window.petTest.finish(text), obsolete)
  await phase('idle')
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.equal(await reply.count(), 0)
  await actor.dblclick()
  await chat.locator('.canvas-chat__stopped').waitFor()
  assert.equal(await chat.getByText(obsolete).count(), 0)
  await calls(3, 1)
  console.log('PASS stroll, stable focus and dialog, reading and streaming, approach and knock, background choices, one session, draft, expansion and cancellation')

  // A small canvas still needs an accessible final paragraph, retry and
  // continue buttons when the assistant is closed. Motion may be disabled.
  await page.setViewportSize({ width: 900, height: 600 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(base + '?theme=light')
  await page.locator('[data-viewport-ready="true"]').waitFor()
  await actor.dblclick()
  const sendAndClose = async (text, count) => {
    await input.fill(text)
    await button(chat, '发送').click()
    await page.waitForFunction(n => window.petTest.requests.length === n, count)
    await button(chat, '收起助手').click()
    await chat.waitFor({ state: 'hidden' })
  }
  await sendAndClose('写一份按镜头拆分的场景说明。', 1)
  const end = '最后一个镜头，列车驶入远山。'
  const long = Array.from({ length: 48 }, (_, i) =>
    '镜头 ' + (i + 1) + '，清晨的小站里，阳光落在候车室的窗台上。').concat(end).join('\n\n')
  await page.evaluate(text => window.petTest.finish(text), long)
  const body = reply.locator('.pet-reply__body')
  const footer = button(reply, '继续聊')
  await reply.getByText(end, { exact: true }).waitFor()
  assert.ok(await body.evaluate(el => el.scrollHeight > el.clientHeight * 2 && el.scrollWidth <= el.clientWidth + 1))
  assert.ok(await reply.evaluate(el => {
    const box = el.getBoundingClientRect()
    return box.x >= 0 && box.y >= 0 && box.right <= innerWidth && box.bottom <= innerHeight
  }), 'A long answer stays inside the viewport')
  const prior = await footer.boundingBox()
  await body.hover()
  await page.mouse.wheel(0, 12000)
  await page.waitForFunction(() => {
    const panel = document.querySelector('[data-pet-reply] .pet-reply__body')
    return panel && panel.scrollTop + panel.clientHeight >= panel.scrollHeight - 2
  })
  assert.deepEqual(await footer.boundingBox(), prior, 'Only the reply body should scroll')
  await capture('long-reply')
  const title = await reply.locator('.pet-dialog__title').boundingBox()
  await drag({ x: title.x + 50, y: title.y + 15 }, { x: title.x - 85, y: title.y + 110 })
  assert.ok(Math.abs((await footer.boundingBox()).x - prior.x) > 50, 'Long replies can also be moved by their title')
  await footer.click()
  await chat.getByText(end, { exact: true }).waitFor()
  assert.equal(await reply.count(), 0)
  await calls(1)

  const retryPrompt = '把最后一个镜头改成日落。'
  const failure = '模型暂时无法连接，请稍后重试。'
  await sendAndClose(retryPrompt, 2)
  await page.evaluate(message => {
    window.petTest.emit({ type: 'error', message })
    window.petTest.emit({ type: 'done', reason: 'error' })
  }, failure)
  await phase('error')
  await reply.getByText(failure, { exact: false }).waitFor()
  const retry = button(reply, '重发原消息')
  await retry.waitFor()
  await capture('retry')
  await calls(2)
  await retry.click()
  await page.waitForFunction(() => window.petTest.requests.length === 3)
  const [, failed, retried] = await page.evaluate(() => window.petTest.requests)
  assert.equal(retried.sessionKey, failed.sessionKey)
  assert.equal(retried.displayPrompt, retryPrompt)
  await reply.waitFor({ state: 'hidden' })
  const fixed = '最后一镜改成了日落。'
  await page.evaluate(text => window.petTest.finish(text), fixed)
  await reply.getByText(fixed, { exact: true }).waitFor()
  assert.equal(await retry.count(), 0)
  await calls(3)
  await page.mouse.click(100, 130)
  await reply.waitFor({ state: 'hidden' })
  await actor.dblclick()
  await chat.getByText(fixed, { exact: true }).waitFor()
  await calls(3)

  // Hiding animations must never block delivery while waiting for a knock.
  // All options should still be reachable in a smaller workspace.
  const detailed = {
    id: 'pick-story',
    prompt: '已经整理好候车室、站台、山间列车几个场景，开场的长镜头你更喜欢哪一种？选好后我再把色彩和光线统一到整个故事里。',
    options: [
      '晨雾里缓慢亮起一排昏黄的灯，窗外能看见几只小鸟飞过',
      '从老车站挂钟的特写拉远，露出空荡荡的候车大厅和检票口',
      '沿着铁轨低角度跟拍，让清晨的露水在镜头前闪过',
      '用一张揉皱的车票转场，切到列车慢慢驶来的远景',
      '镜头跟着背着书包的孩子，从站外一路走进第一节车厢',
      '从云层上方慢慢穿过山谷，让列车在晨光里消失在远方',
    ].map((label, i) => ({ id: String(i + 1), label, value: label })),
  }
  await sendAndClose(prompt, 4)
  await ask(detailed)
  await phase('waiting')
  await checkChoices(detailed)
  assert.equal(await actor.locator('.pet-offer-art').evaluate(el => getComputedStyle(el).backgroundPosition),
    '100% 100%', 'Reduced motion keeps the stacked choice pose')
  await capture('decision-six')
  await page.setViewportSize({ width: 610, height: 510 })
  await checkChoices(detailed)
  await capture('decision-narrow')
  const offset = await page.evaluate(() => window.petTest.snapshot().canvasOffset)
  await button(choices, detailed.options[0].label).hover()
  await page.mouse.wheel(0, 900)
  await page.waitForFunction(() => {
    const list = document.querySelector('[data-pet-choices] .pet-choice__tickets')
    return list?.scrollTop > 0 && list.scrollTop + list.clientHeight >= list.scrollHeight - 2
  })
  assert.deepEqual(await page.evaluate(() => window.petTest.snapshot().canvasOffset), offset, 'Scrolling choices leaves the canvas in place')
  await settle(choices)
  await capture('decision-scrolled')
  for (const option of detailed.options) await button(choices, option.label).click({ trial: true })
  await button(choices, '自己补充').click()
  await chat.waitFor()
  await button(choices, detailed.options[0].label).click({ trial: true })
  await chat.locator('.canvas-assistant__messages').getByText(detailed.prompt, { exact: true }).waitFor()
  await button(chat, '收起助手').click()
  await checkChoices(detailed)
  await page.mouse.click(100, 130)
  await choices.waitFor({ state: 'hidden' })
  await phase('idle')
  await actor.dblclick()
  const messages = chat.locator('.canvas-assistant__messages')
  await messages.getByText(detailed.prompt, { exact: true }).waitFor()
  assert.ok(await button(messages, detailed.options[0].label).isEnabled(), 'Dismissed choices can be answered later')
  await button(choices, detailed.options[0].label).click({ trial: true })
  await calls(4)
  console.log('PASS reduced-motion compact layout and choices, scrolling, continue, error, single retry and blank-canvas dismissal')
})
