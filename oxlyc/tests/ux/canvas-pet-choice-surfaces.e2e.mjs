// node tests/ux/canvas-pet-choice-surfaces.e2e.mjs
/* global window, StorageEvent */
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-pet-choice-surfaces', async (page, { base, output }) => {
  page.setDefaultTimeout(8000)
  await page.setViewportSize({ width: 1280, height: 785 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc.canvas-pet.v1', 'true')
    localStorage.setItem('oxlyc:canvas:composer-pinned', 'false')
  })
  await page.route('**/image/*.png', route => route.fulfill({
    path: path.resolve('resources/onboarding-demo/shot-2.jpg'), contentType: 'image/jpeg',
  }))
  const actor = page.locator('[data-canvas-pet]')
  const tickets = page.locator('[data-pet-choices]')
  const chat = page.locator('[data-pet-chat]')
  const dock = page.locator('.generation-canvas-v2-assistant[data-collapsed="false"]')
  const input = page.getByRole('textbox', { name: '画布助手输入' })
  const button = (scope, name) => scope.getByRole('button', { name, exact: true })
  const messages = scope => scope.locator('.canvas-assistant__messages')
  const screenshot = name => page.screenshot({ path: path.join(output, name + '.png') })
  const count = n => page.waitForFunction(n => window.petTest.requests.length === n, n)
  const question = { id: 'light', originCanvasId: 'garden', prompt: '画面的光线要哪一种？', options: [
    { id: 'day', label: '晨光', value: '请用清晨柔和的光线' }, { id: 'night', label: '月光', value: '请用夜晚清冷的月光' },
  ] }
  const ask = async (surface, n, extra = false) => {
    await input.fill('选择画面光线')
    await button(surface, '发送').click()
    await count(n)
    await page.evaluate(({ question, extra, n }) => {
      const emit = activity => window.petTest.emit({ type: 'canvas-activity', activity })
      if (extra) emit({ id: 'check-' + n, kind: 'notice', toolName: 'oxlyc_generate', label: '生成费用提醒',
        message: '本次生成可能消耗额度', status: 'done' })
      emit({ id: 'ask-' + n, kind: 'question', toolName: 'oxlyc_ask_user', label: '等待你的选择', status: 'done',
        question: { ...question, id: question.id + n } })
      window.petTest.finish('请选择光线。')
    }, { question, extra, n })
    await button(messages(surface), '月光').waitFor()
    await button(tickets, '月光').click({ trial: true })
    assert.equal(await tickets.count(), 1)
  }
  const answer = async (surface, from, n) => {
    await button(from, '月光').click()
    await tickets.waitFor({ state: 'hidden' })
    await button(messages(surface), '月光').waitFor({ state: 'hidden' })
    await count(n)
    await page.evaluate(() => window.petTest.finish('好的。'))
    const requests = await page.evaluate(() => window.petTest.requests)
    assert.equal(requests.length, n)
    assert.ok(requests.at(-1).prompt.includes(question.options[1].value))
  }
  await page.goto(base + '?persistChat')
  await page.locator('[data-viewport-ready="true"]').waitFor()
  await actor.dblclick()
  await ask(chat, 1)
  await button(chat, '展开画布助手').click()
  await button(messages(dock), '月光').click({ trial: true })
  await actor.waitFor()
  await button(tickets, '月光').click({ trial: true })
  await screenshot('sidebar')
  await answer(dock, tickets, 2)
  await actor.waitFor({ state: 'hidden' })
  await ask(dock, 3, true)
  await tickets.locator('.pet-choice__detail').waitFor()
  await screenshot('detail')
  await answer(dock, messages(dock), 4)
  console.log('PASS Hermes questions reach Ranran on expansion and from sidebar, either control answers once')

  await button(dock, '收起助手').click()
  await page.setViewportSize({ width: 790, height: 570 })
  await page.evaluate(() => localStorage.setItem('oxlyc.pet-dialog-size.v1', JSON.stringify({ width: 1580, height: 1100 })))
  await actor.dblclick()
  await ask(chat, 5)
  await chat.locator('[data-pet-choice-slot] [data-pet-choices][data-portrait]').waitFor()
  await screenshot('compact')
  await answer(chat, tickets, 6)
  await ask(chat, 7)
  await page.evaluate(() => {
    const key = 'oxlyc.canvas-pet.v1'
    localStorage.setItem(key, 'false')
    window.dispatchEvent(new StorageEvent('storage', { key }))
  })
  await actor.waitFor({ state: 'hidden' })
  await tickets.waitFor({ state: 'hidden' })
  await page.locator('.generation-canvas-v2-assistant__launcher').click()
  await answer(dock, messages(dock), 8)
  console.log('PASS oversized floating dialog, portrait tickets, normal mode and no duplicate answers')

  await page.setViewportSize({ width: 1280, height: 785 })
  await page.evaluate(() => localStorage.removeItem('oxlyc.pet-dialog-size.v1'))
  await page.goto(base + '?artModel')
  await page.locator('[data-viewport-ready="true"]').waitFor()
  await page.evaluate(() => {
    const catalog = window.oxlycDesktop.modelCatalog
    const original = catalog.listModels
    catalog.listModels = params => original(params).map(row => ({ ...row, imageTaskKinds: ['text_to_image'] }))
  })
  const special = async (n, toolName, question) => {
    await input.fill('让我选')
    await button(chat, '发送').click()
    await count(n)
    await page.evaluate(({ toolName, question }) => {
      window.petTest.emit({ type: 'canvas-activity', activity: {
        id: 'ask-' + question.id, kind: 'question', toolName, label: '等待你的选择', status: 'done',
        question: { ...question, originCanvasId: 'garden' },
      } })
      window.petTest.finish('请确认选项。')
    }, { toolName, question })
  }
  await actor.dblclick()
  await special(1, 'oxlyc_generate', {
    id: 'shot-ask', prompt: '选择站位图首图模型', shotModelPicker: { phase: 'initial' }, shotModelCanvasId: 'garden',
    options: [{ id: 'later', label: '稍后选择', value: '这次先不做站位图。' }],
  })
  const model = scope => scope.getByRole('combobox', { name: '首图模型', exact: true })
  await model(tickets).selectOption({ index: 1 })
  assert.equal(await model(messages(chat)).inputValue(), await model(tickets).inputValue())
  await screenshot('model')
  await button(tickets, '稍后选择').click()
  await count(2)
  await tickets.waitFor({ state: 'hidden' })
  await page.evaluate(() => window.petTest.finish('好的。'))
  await special(3, 'oxlyc_drama_analysis', {
    id: 'writing-ask', prompt: '选择写词规则', writingSkillPicker: true,
    options: [{ id: 'writer-0', label: '清透水彩', value: '本次全剧资产写词使用 promptSkill="soft"。', source: '画布技能库' }],
  })
  await button(tickets.locator('.writing-choice'), '清透水彩').click({ trial: true })
  await button(messages(chat).locator('.writing-choice'), '清透水彩').click({ trial: true })
  await screenshot('writing')
  console.log('PASS shared live model selection and native writing rule cards')
})
