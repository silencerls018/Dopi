import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-native-assistant.fixture.tsx', 'canvas-assistant-questions', async (page, { base, output }) => {
  for (const theme of ['dark', 'light']) {
  await page.setViewportSize({ width: 1100, height: 820 })
  await page.goto(base + `?receipts=1&theme=${theme}`)
  await page.getByRole('button', { name: '选择本机智能体', exact: true }).click()
  const input = page.getByRole('textbox', { name: '画布助手输入' })
  await input.fill('用 8.2 生成图片')
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await page.waitForFunction(() => nativeCanvasAudit.requests.length === 1)
  const question = { id: 'model-question', prompt: '请选择要使用的生图方式。也可以选择本地模型，或者先存成画布图片草稿节点，稍后手动生成。', options: [
    { id: 'workbuddy', label: 'WorkBuddy 官方 CLI 默认媒体模型（我的）', value: '使用 WorkBuddy' },
    { id: 'antigravity', label: 'Antigravity 平台默认（原生）', value: '使用 Antigravity' },
    { id: 'qoder', label: 'Qoder 平台默认（原生）', value: '使用 Qoder' },
    { id: 'yes', label: 'Codex 生图（登录额度）', value: '使用 Codex 原生生图（登录额度）' },
    { id: 'local', label: '本地 ComfyUI / 即梦本地 CLI', value: '使用本地模型' },
    { id: 'draft', label: '先存成画布图片草稿节点，稍后手动生成', value: '先保存草稿' },
  ] }
  await page.evaluate(question => nativeCanvasFixture.emit({ type: 'canvas-activity', activity: {
    id: 'ask', kind: 'question', toolName: 'oxlyc_ask_user', label: '等待你的选择', status: 'done', question,
  } }), question)
  const card = page.getByRole('region', { name: question.prompt })
  await card.waitFor()
  for (const width of [600, 320]) {
    await page.setViewportSize({ width: width === 320 ? 440 : 1100, height: 1100 })
    await page.evaluate(width => nativeCanvasFixture.resize(width), width)
    assert.equal(await card.evaluate(element => element.scrollWidth <= element.clientWidth + 1), true)
    await card.screenshot({ path: path.join(output, `question-${theme}-${width}.png`) })
  }
  const options = card.locator('.canvas-chat__question-options button')
    await options.first().hover()
    await page.mouse.down()
    await page.waitForFunction(() => {
      const button = document.querySelector('.canvas-chat__question-options button')
      return new DOMMatrix(getComputedStyle(button).transform).m42 > 1.9
    })
    await card.screenshot({ path: path.join(output, `question-${theme}-pressed.png`) })
    await page.mouse.move(0, 0)
    await page.mouse.up()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await options.first().hover()
    assert.equal(await options.first().evaluate(element => getComputedStyle(element).transform), 'none')
    await page.emulateMedia({ reducedMotion: 'no-preference' })
  await options.first().focus()
  await page.keyboard.press('Tab')
  assert.equal(await options.nth(1).evaluate(element => element === document.activeElement && element.matches(':focus-visible')), true)
  assert.equal(await options.nth(1).evaluate(element => getComputedStyle(element).outlineStyle), 'solid')
  await card.screenshot({ path: path.join(output, `question-${theme}-keyboard-focus.png`) })
  await card.getByRole('button', { name: '自己补充' }).click()
  assert.equal(await input.evaluate(element => element === document.activeElement), true)
  await input.fill('尚未发送的补充草稿')
  const choice = card.getByRole('button', { name: 'Codex 生图（登录额度）', exact: true })
  if (theme === 'light') { await choice.focus(); await page.keyboard.press('Enter') }
  else await choice.click()
  await card.getByText('已选择：Codex 生图（登录额度）').waitFor()
  assert.equal(await input.inputValue(), '尚未发送的补充草稿')
  assert.equal(await choice.isDisabled(), true)
  assert.equal(await choice.evaluate(element => getComputedStyle(element).opacity), '1')
  await card.screenshot({ path: path.join(output, `question-${theme}-selected.png`) })
  await page.evaluate(() => nativeCanvasFixture.emit({ type: 'result', result: { text: '等你选择。' } }))
  await page.waitForFunction(() => nativeCanvasAudit.requests.length === 2)
  assert.match(await page.evaluate(() => nativeCanvasAudit.requests[1].message), /使用 Codex 原生生图（登录额度）/)
  await page.evaluate(() => nativeCanvasFixture.emit({ type: 'canvas-activity', activity: {
    id: 'generate', toolName: 'oxlyc_generate', label: '生成素材', status: 'running', startedAt: Date.now(),
  } }))
  await page.getByRole('status').filter({ hasText: '正在生成素材，结果会自动放到画布' }).waitFor()
  await page.setViewportSize({ width: 440, height: 820 })
  await page.evaluate(() => nativeCanvasFixture.resize(320))
  assert.equal(await card.evaluate(element => element.scrollWidth <= element.clientWidth + 1), true)
  await page.screenshot({ path: path.join(output, `question-and-generation-${theme}-440.png`) })
  await page.evaluate(() => nativeCanvasFixture.emit({ type: 'result', result: { text: '测试完成。' } }))
  await page.waitForFunction(() => (sessionStorage.getItem('receipt-conversations') || '').includes('"answer":"yes"'))
  await page.reload()
  await page.getByRole('region', { name: question.prompt }).getByText('已选择：Codex 生图（登录额度）').waitFor()
  await page.evaluate(() => sessionStorage.clear())
  console.log(`PASS ${theme}: responsive question choices, keyboard selection, free text, queued answer, duplicate-click protection, draft preservation, persistence and visible generation status`)
  }
})
