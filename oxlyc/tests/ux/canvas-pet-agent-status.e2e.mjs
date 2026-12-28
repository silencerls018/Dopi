// node tests/ux/canvas-pet-agent-status.e2e.mjs
/* global window, document */
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'
import { switchCanvasScene } from './helpers/canvasScenes.mjs'

// Use the real send pipeline, picker and conversation store. Capture each
// mock provider's event sink independently so replies can finish out of order.
await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-pet-agent-status', async (page, { base, output }) => {
  page.setDefaultTimeout(15000)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc.canvas-pet.v1', 'true')
    localStorage.setItem('oxlyc:canvas:composer-pinned', 'false')
    const width = Number(new URLSearchParams(window.location.search).get('width'))
    localStorage.setItem('oxlyc.pet-dialog-size.v1', JSON.stringify({ width, height: 324 }))
  })
  const actor = page.locator('[data-canvas-pet]')
  const chat = page.locator('[data-pet-chat]')
  const trigger = chat.locator('[data-pet-agent]')
  const menu = chat.locator('[data-pet-picker]')
  const grid = menu.locator('.pet-dialog__agents')
  const items = grid.locator('button[aria-pressed]')
  const choice = name => grid.getByRole('button', { name, exact: true })
  const input = chat.getByRole('textbox', { name: '画布助手输入' })
  const button = name => chat.getByRole('button', { name, exact: true })
  const checkState = async (name, phase, label) => {
    const state = phase ? '[data-agent-status="' + phase + '"]' : ':not([data-agent-status])'
    const item = choice(name).and(menu.locator('button' + state))
    await item.waitFor()
    if (phase) {
      const summary = await item.locator('.pet-dialog__agent-summary').innerText()
      assert.match(summary, label || /\S/)
      assert.equal(await item.getAttribute('aria-description'), summary)
      assert.equal(await item.locator('.pet-dialog__agent-symbol svg').count(), 1)
    } else {
      assert.equal(await item.locator('.pet-dialog__agent-summary, .pet-dialog__agent-symbol').count(), 0)
    }
  }
  const show = async () => {
    await trigger.click()
    await menu.waitFor()
  }
  const choose = async name => {
    if (!(await menu.isVisible())) await show()
    await choice(name).click()
    await menu.waitFor({ state: 'hidden' })
    assert.equal(await trigger.locator('strong').innerText(), name)
  }
  const send = async (agent, text) => {
    const index = await page.evaluate(() => window.petTest.requests.length)
    await input.fill(text)
    await button('发送').click()
    await page.waitForFunction(n => window.petTest.requests.length === n + 1, index)
    const actual = await page.evaluate(key => {
      const audit = window.petTest
      audit.providers[key] = { emit: audit.emit, finish: audit.finish }
      return audit.requests.at(-1).agent ?? 'hermes'
    }, agent)
    assert.equal(actual, agent)
  }
  const receipt = (agent, activity) => page.evaluate(({ agent, activity }) => {
    window.petTest.providers[agent].emit({ type: 'canvas-activity', activity: {
      startedAt: Date.now(), targetCanvasId: 'garden', ...activity,
    } })
  }, { agent, activity })
  const finish = (agent, text) => page.evaluate(({ agent, text }) => window.petTest.providers[agent].finish(text), { agent, text })
  const capture = async name => {
    await page.mouse.move(12, 48)
    await menu.evaluate(async el => {
      await document.fonts.ready
      await Promise.all(Array.from(el.querySelectorAll('img'), img => img.decode()))
    })
    await menu.screenshot({ path: path.join(output, name + '.png') })
    assert.ok(await grid.evaluate(el => el.clientWidth >= el.scrollWidth), 'Picker fits horizontally')
    assert.deepEqual(await items.evaluateAll(rows => rows.flatMap(row => {
      const parts = [...row.children].map(child => child.getBoundingClientRect())
      const overlaps = parts.some((a, i) => parts.slice(i + 1).some(b =>
        Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1))
      return overlaps || row.scrollWidth > row.clientWidth + 1 ? [row.getAttribute('aria-label')] : []
    })), [], 'Name, logo, summary and state symbol never overlap')
  }
  const start = async (theme, width) => {
    await page.goto(base + '?theme=' + theme + '&width=' + width)
    await page.locator('[data-viewport-ready=true]').waitFor()
    await page.evaluate(() => {
      window.oxlycDesktop.nativeCanvas.directApi = true
      window.oxlycDesktop.platform = 'win32'
      window.petTest.providers = {}
    })
    await actor.press('Enter')
    await trigger.waitFor()
    await show()
    assert.equal(await items.count(), 12)
    assert.equal(await grid.locator('[data-agent-status]').count(), 0)
    assert.equal(await choice('Dopi API').locator('img').count(), 1)
    const order = await items.evaluateAll(rows => rows.map(item => item.getAttribute('aria-label')))
    await choose('Hermes')
    await send('hermes', '帮我润色巷口相遇这个镜头。')
    await choose('WorkBuddy')
    await send('workbuddy', '这一幕有什么适合的拍法？')
    await choose('Gemini')
    await send('gemini', '找一下下一场需要用到的道具。')
    await choose('TRAE CN')
    await send('traedesktop', '这段对白符合人物性格吗？')
    await choose('Codex')
    await send('codex', '把这两个镜头按顺序排一下。')
    await show()
    // Update both the selected and a background assistant with the picker open.
    await receipt('codex', { id: 'layout', toolName: 'oxlyc_organize_canvas', label: '整理画布', status: 'running' })
    await receipt('gemini', { id: 'script', toolName: 'oxlyc_drama_analysis', label: '分析剧本', status: 'running' })
    await receipt('hermes', { id: 'prompt', toolName: 'oxlyc_set_node_prompt', label: '设置节点提示词', status: 'done',
      mutation: { state: 'applied', canvasId: 'garden', edited: ['shot-0'] },
      references: [{ kind: 'node', id: 'shot-0', projectId: 'pet-test', canvasId: 'garden', label: '巷口相遇' }] })
    await finish('hermes', '巷口相遇的镜头已更新。')
    await receipt('workbuddy', { id: 'pick', toolName: 'oxlyc_ask_user', label: '等待你的选择', kind: 'question', status: 'done',
      question: { id: 'style', prompt: '选择镜头风格', originCanvasId: 'garden', options: [
        { id: 'steady', label: '固定机位', value: '使用固定机位' }, { id: 'moving', label: '手持跟拍', value: '使用手持跟拍' },
      ] } })
    await finish('workbuddy', '请选择镜头风格。')
    await page.evaluate(() => window.petTest.providers.traedesktop.emit({ type: 'error', message: '读取附件失败，请重新添加。' }))
    await checkState('Codex', 'working', /整理|排版/)
    await checkState('Gemini', 'working', /剧本/)
    await checkState('Hermes', 'done', /提示词/)
    await checkState('WorkBuddy', 'waiting')
    await checkState('TRAE CN', 'error')
    await checkState('豆包')
    assert.equal(await choice('Codex').getAttribute('aria-pressed'), 'true')
    assert.deepEqual(await items.evaluateAll(rows => rows.map(item => item.getAttribute('aria-label'))), order)
    assert.equal(await grid.locator('[data-agent-status=working]').count(), 2)
    assert.match(await menu.getByRole('status').innerText(), /2 位工作中/)
    assert.equal(await grid.locator('[data-agent-status=done]').count(), 1)
    assert.equal(await grid.locator('[data-agent-status=working] .work-dot-matrix').count(), 2)
    assert.equal(await grid.locator('[data-agent-status=done] [data-dot-kind=done]').count(), 1)
    assert.deepEqual(await page.evaluate(() => [window.petTest.requests.length, window.petTest.generated, window.petTest.cancelled]), [5, 0, 0])
    await capture(theme + '-' + width)
    console.log('PASS', theme, width, 'parallel work, decisions, failures, saved prompts and stable agent order')
  }
  try {
    await start('light', 390)
    await start('dark', 272)
    await start('dark', 390)
    await page.keyboard.press('Escape')
    await menu.waitFor({ state: 'hidden' })
    await show()
    await checkState('Hermes', 'done')
    await receipt('codex', { id: 'layout', toolName: 'oxlyc_organize_canvas', label: '整理画布', status: 'done',
      mutation: { state: 'applied', canvasId: 'garden', layout: true } })
    await finish('codex', '两个镜头已排好。')
    await checkState('Codex', 'done', /整理|排版/)
    // Wait past the actual read threshold. Replies covered by the picker
    // must remain unread even in the currently selected conversation.
    await page.waitForTimeout(800)
    await checkState('Codex', 'done')
    await choose('Hermes')
    await chat.getByText('巷口相遇的镜头已更新。', { exact: true }).waitFor()
    await page.waitForTimeout(850)
    await show()
    await checkState('Hermes')
    await checkState('Codex', 'done')
    await checkState('WorkBuddy', 'waiting')
    await choose('WorkBuddy')
    await chat.locator('.canvas-assistant__messages').getByRole('button', { name: '手持跟拍' }).waitFor()
    await show()
    await checkState('WorkBuddy', 'waiting')
    console.log('PASS only viewing the corresponding result clears its badge, unanswered decisions persist')

    await choose('Codex')
    await chat.getByText('两个镜头已排好。', { exact: true }).waitFor()
    await choose('Qoder')
    await send('qoder', '这两个画面的构图有何区别？')
    await button('展开画布助手').click()
    const sidebar = page.locator('.generation-canvas-v2-assistant.canvas-assistant')
    await sidebar.getByRole('button', { name: '新对话', exact: true }).click()
    await sidebar.getByText('这两个画面的构图有何区别？', { exact: true }).waitFor({ state: 'hidden' })
    await sidebar.getByRole('button', { name: '收起助手', exact: true }).click()
    await actor.press('Enter')
    await input.fill('新对话中的草稿')
    await show()
    await checkState('Qoder', 'working')
    assert.equal(await choice('Qoder').getAttribute('aria-pressed'), 'true')
    await finish('qoder', '第一个画面的主体更靠左。')
    await checkState('Qoder', 'reply', /回复/)
    await choose('Qoder')
    await chat.getByText('第一个画面的主体更靠左。', { exact: true }).waitFor()
    assert.equal(await input.inputValue(), '')
    await button('展开画布助手').click()
    await sidebar.getByRole('button', { name: '会话历史', exact: true }).click()
    await page.getByRole('dialog', { name: '会话历史' }).getByRole('button', { name: '新对话', exact: true }).click()
    await sidebar.getByRole('button', { name: '收起助手', exact: true }).click()
    await actor.press('Enter')
    assert.equal(await input.inputValue(), '新对话中的草稿')
    console.log('PASS selecting an already active agent opens the right background thread with its own draft')

    await choose('Gemini')
    await button('停止回复').click()
    await chat.locator('.canvas-chat__stopped').waitFor()
    await show()
    await checkState('Gemini')
    console.log('PASS ordinary replies differ from delivered work and stopped turns never appear completed')

    await page.evaluate(() => {
      const client = window.oxlycDesktop.nativeCanvas
      const models = client.models
      window.petTest.owner = 'a'.repeat(64)
      client.models = async (...args) => ({ ...await models(...args), accountKey: window.petTest.owner })
    })
    await choose('豆包')
    await send('doubao', '看看这个画面')
    await choose('Codex')
    await finish('doubao', '这是一个远景。')
    await show()
    await checkState('豆包', 'reply')
    await page.evaluate(() => {
      window.dispatchEvent(new Event('blur'))
      window.petTest.owner = 'b'.repeat(64)
      window.dispatchEvent(new Event('focus'))
    })
    await checkState('豆包')
    await choose('豆包')
    await send('doubao', '新账号提问')
    assert.equal(await page.evaluate(() => window.petTest.requests.at(-1).expectedDoubaoAccount), 'b'.repeat(64))
    assert.equal(await chat.getByText('这是一个远景。', { exact: true }).count(), 0)
    await finish('doubao', '新账号回复')
    console.log('PASS Doubao can finish in the background, and account changes cannot expose a previous result')

    await page.goto(base + '?persistChat&theme=dark&width=390')
    await page.locator('[data-viewport-ready=true]').waitFor()
    await page.evaluate(() => { window.petTest.providers = {} })
    await actor.press('Enter')
    await choose('Hermes')
    await send('hermes', '旧场景中的镜头怎么拍？')
    await button('收起助手').click()
    await switchCanvasScene(page, 1, '1-2')
    await page.waitForFunction(() => !window.petTest.snapshot().nodes.length)
    await finish('hermes', '从巷口缓缓推进。')
    await page.waitForFunction(() => Object.values(JSON.parse(sessionStorage.getItem('pet-chat'))?.roles || {})
      .some(role => role.generation?.threads.some(thread => thread.canvasUnread?.length)))
    await actor.press('Enter')
    await show()
    await checkState('Hermes')
    await page.reload()
    await page.locator('[data-viewport-ready=true]').waitFor()
    await actor.press('Enter')
    await show()
    await checkState('Hermes', 'reply')
    await choose('Hermes')
    await chat.getByText('从巷口缓缓推进。', { exact: true }).waitFor()
    await page.waitForTimeout(850)
    await show()
    await checkState('Hermes')
    assert.equal(await page.evaluate(() => window.petTest.requests.length), 0)
    console.log('PASS shared Hermes result stays on its source canvas and survives restart without resubmitting')
  } catch (error) {
    await page.screenshot({ path: path.join(output, 'failed.png') })
    if (await menu.isVisible()) console.error('Picker state:', await grid.innerText())
    throw error
  }
}, { deviceScaleFactor: 1.5 })
