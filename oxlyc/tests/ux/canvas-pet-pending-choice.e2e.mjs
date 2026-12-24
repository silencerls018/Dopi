// node tests/ux/canvas-pet-pending-choice.e2e.mjs
/* global window, document */
import assert from 'node:assert/strict'
import { openSceneMenu, switchCanvasScene } from './helpers/canvasScenes.mjs'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-pet-pending-choice', async (page, { base, output }) => {
  page.setDefaultTimeout(8000)
  await page.setViewportSize({ width: 1200, height: 780 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc.canvas-pet.v1', 'true')
    localStorage.setItem('oxlyc:canvas:composer-pinned', 'false')
    for (const id of ['garden', 'station']) localStorage.setItem('oxlyc:canvas-assistant:v1:' + JSON.stringify(['pet-test', id]),
      JSON.stringify({ mode: 'native', agent: 'workbuddy', modelsByAgent: { workbuddy: 'local-test' } }))
  })
  await page.route('**/image/*.png', route => route.fulfill({
    path: path.resolve('resources/onboarding-demo', route.request().url().endsWith('/0.png') ? 'shot-2.jpg' : 'shot-3.jpg'),
    contentType: 'image/jpeg',
  }))
  const question = {
    id: 'pick-story', originCanvasId: 'garden',
    prompt: '这组图先画哪个故事方向？（保留原人物和服装、保持面部写死、暗调、无画面文字、非平视机位、少许侧逆光，使用豆包5.5、9:16）',
    options: ['梨花带雨·小姐含泪', '丫鬟雨夜奔走', '小姐旋舞收势', '主仆双人·小姐与丫鬟'].map((label, i) =>
      ({ id: 'story-' + i, label, value: '先讨论这个方向：' + label })),
  }
  const actor = page.locator('[data-canvas-pet]')
  const chat = page.locator('[data-pet-chat]')
  const input = page.getByRole('textbox', { name: '画布助手输入' })
  const tickets = page.locator('[data-pet-choices]')
  const pending = page.locator('[data-pet-pending]')
  const button = (scope, name) => scope.getByRole('button', { name, exact: true })
  const screenshot = name => page.screenshot({ path: path.join(output, name + '.png') })
  const checkTickets = async () => {
    await tickets.getByText(question.prompt, { exact: true }).waitFor()
    for (const { label } of question.options) await button(tickets, label).click({ trial: true })
    assert.equal(await input.count(), 0, 'No need to open the assistant to choose')
    assert.equal(await tickets.count(), 1)
    assert.equal(await pending.count(), 0)
  }
  // A Playwright click would scroll a clipped choice into view. Measure its
  // actual position first, while no pointer or keyboard input is helping.
  const checkVisibleInChat = () => page.waitForFunction(() => {
    const pane = document.querySelector('[data-pet-chat] .canvas-assistant__messages')
    if (!pane || pane.scrollHeight < pane.clientHeight * 2) return false
    const view = pane.getBoundingClientRect()
    const buttons = [...pane.querySelectorAll('.canvas-chat__question-options button')]
    return buttons.length === 4 && buttons.every(button => {
      const box = button.getBoundingClientRect()
      return box.top >= view.top && box.bottom <= view.bottom
    })
  })
  const draft = '全都要'
  const emitQuestion = (item = question) => page.evaluate(question => window.petTest.emit({ type: 'canvas-activity', activity: {
    id: 'ask-' + question.id, kind: 'question', toolName: 'oxlyc_ask_user', label: '等待你的选择', status: 'done', question,
  } }), item)
  await page.goto(base + '?persistChat')
  await page.locator('[data-viewport-ready="true"]').waitFor()
  await actor.dblclick()
  await input.fill('帮我想四个画面方向，先让我选。')
  await button(chat, '发送').click()
  await page.waitForFunction(() => window.petTest.requests.length === 1)
  const request = await page.evaluate(() => window.petTest.requests[0])
  assert.equal(request.agent, 'workbuddy')
  await input.fill(draft)
  await emitQuestion()
  await button(chat, question.options[0].label).waitFor()
  const content = '本轮是审美咨询，只读不出图。已列出四个方向供你选择。' + '\n\n这是一段较长的创作说明，包含画面构图、色彩与用光。'.repeat(24)
  await page.evaluate(content => {
    window.petTest.emit({ type: 'content-delta', delta: content })
    window.petTest.finish(content)
  }, content)
  await chat.getByText('本轮是审美咨询，只读不出图。已列出四个方向供你选择。').waitFor()
  await checkVisibleInChat()
  await button(tickets, question.options[0].label).click({ trial: true })
  const [ticketBox, chatBox] = await Promise.all([tickets.boundingBox(), chat.boundingBox()])
  assert.ok(ticketBox.x + ticketBox.width <= chatBox.x || ticketBox.x >= chatBox.x + chatBox.width ||
    ticketBox.y + ticketBox.height <= chatBox.y || ticketBox.y >= chatBox.y + chatBox.height, 'Tickets do not cover the floating dialog')
  await screenshot('floating')
  const messages = chat.locator('.canvas-assistant__messages')
  await messages.hover()
  await page.mouse.wheel(0, -3000)
  await page.waitForFunction(() => document.querySelector('[data-pet-chat] .canvas-assistant__messages')?.scrollTop === 0)
  await button(chat, '等你选择').click()
  await checkVisibleInChat()
  await button(chat, '收起助手').click()
  await checkTickets()
  await screenshot('live')
  await button(tickets, '自己补充').click()
  assert.equal(await input.inputValue(), draft)
  await button(chat, '收起助手').click()
  await checkTickets()
  console.log('PASS WorkBuddy question after a long response, unsent draft and handoff')

  // Rehydrate the real saved native thread while the default Hermes bucket
  // is empty. No active request can regenerate the missing delivery token.
  const saved = await page.evaluate(() => JSON.parse(sessionStorage.getItem('pet-chat')))
  const generation = saved.roles['canvas-native-workbuddy:garden'].generation
  assert.equal(generation.activeId, request.threadId)
  const last = generation.threads.find(t => t.id === generation.activeId).messages.at(-1)
  assert.equal(last.status, 'done')
  assert.equal(last.canvasActivity.at(-1).question.id, question.id)
  assert.equal(last.canvasActivity.at(-1).question.originCanvasId, 'garden')
  await page.reload()
  await actor.waitFor()
  await checkTickets()
  await screenshot('restored')
  assert.equal(await page.evaluate(() => window.petTest.requests.length), 0)
  await page.mouse.click(92, 126)
  await tickets.waitFor({ state: 'hidden' })
  await pending.waitFor()
  assert.equal(await input.count(), 0)
  await actor.dblclick()
  await button(chat, question.options[1].label).waitFor()
  await input.fill(draft)
  await button(chat, '收起助手').click()
  await checkTickets()
  await page.mouse.click(92, 126)
  await tickets.waitFor({ state: 'hidden' })
  await pending.waitFor()
  await screenshot('pending')
  await pending.click()
  await page.locator('[data-canvas-pet][data-pet-work="waiting"]').waitFor()
  assert.equal(await actor.getAttribute('data-pet-approaching'), null, 'Opening the reminder skips the approach and knock')
  await checkTickets()
  assert.equal(await page.evaluate(() => window.petTest.requests.length), 0)
  const picked = question.options[3]
  await button(tickets, picked.label).click()
  await page.waitForFunction(() => window.petTest.requests.length === 1)
  const next = await page.evaluate(() => window.petTest.requests[0])
  assert.deepEqual([next.agent, next.projectId, next.canvasId, next.threadId],
    ['workbuddy', request.projectId, request.canvasId, request.threadId])
  assert.ok(next.message.includes(picked.value) && !next.message.includes(draft))
  const result = '收到，先讨论最后一个方向。'
  await page.evaluate(text => window.petTest.finish(text), result)
  await page.locator('[data-pet-reply]').getByText(result, { exact: true }).waitFor()
  await button(page, '继续聊').click()
  assert.equal(await input.inputValue(), draft)
  assert.deepEqual(await page.evaluate(() => {
    const { requests, generated, cancelled } = window.petTest
    return [requests.length, generated, cancelled]
  }), [1, 0, 0])
  await page.reload()
  await actor.dblclick()
  await chat.getByText('已选择：' + picked.label, { exact: true }).waitFor()
  await button(chat, '收起助手').click()
  await chat.waitFor({ state: 'hidden' })
  assert.equal(await page.locator('[data-pet-work="waiting"], [data-pet-reply], [data-pet-pending]').count(), 0)
  console.log('PASS restored WorkBuddy choices, direct reminder, one answer and no stale prompt')

  // The user leaves while WorkBuddy is composing. A question for the first
  // scene must stay there, even when both scenes use the same native agent.
  await actor.dblclick()
  await input.fill('另外一组画面也让我选。')
  await button(chat, '发送').click()
  await page.waitForFunction(() => window.petTest.requests.length === 1)
  await button(chat, '收起助手').click()
  const switchScene = async name => {
    await switchCanvasScene(page, 1, name)
    const menu = await openSceneMenu(page, 1)
    assert.equal(await menu.getByRole('menuitem', { name, exact: true }).getAttribute('aria-current'), 'true')
    await page.keyboard.press('Escape')
    await menu.waitFor({ state: 'hidden' })
  }
  await switchScene('1-2')
  await page.waitForFunction(() => !window.petTest.snapshot().nodes.length)
  await page.locator('[data-canvas-pet][data-pet-work="idle"]').waitFor()
  await page.evaluate(() => window.petTest.emit({ type: 'content-delta', delta: '请选择故事方向。' }))
  await emitQuestion({ ...question, id: 'pick-next' })
  await page.evaluate(() => window.petTest.finish('请选择故事方向。'))
  await page.waitForFunction(() => {
    const { generation } = JSON.parse(sessionStorage.getItem('pet-chat')).roles['canvas-native-workbuddy:garden']
    const row = generation.threads.find(t => t.id === generation.activeId).messages.at(-1)
    return row.status === 'done' && row.canvasActivity?.at(-1).question?.id === 'pick-next'
  })
  assert.equal(await page.locator('[data-pet-work="waiting"], [data-pet-reply], [data-pet-pending]').count(), 0)
  await switchScene('1-1')
  await checkTickets()
  await screenshot('scene-return')
  assert.equal(await page.evaluate(() => window.petTest.requests.length), 1)
  console.log('PASS WorkBuddy background question stays on its own scene and reappears on return')
})
