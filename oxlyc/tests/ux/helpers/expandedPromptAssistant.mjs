/* global document */
import assert from 'node:assert/strict'
import path from 'node:path'

export async function checkAssistantLayout(page, node, output) {
  await page.setViewportSize({ width: 1500, height: 950 })
  const launcher = page.locator('.generation-canvas-v2-assistant__launcher')
  const assistant = page.locator('.canvas-assistant')
  const workspace = page.locator('.workbench-generation').filter({ has: node })
  const preview = workspace.locator('.workbench-generation__drop')
  const ready = page.locator('.canvas-loading-boundary[aria-busy="false"]')
  const expanded = page.getByRole('dialog', { name: '放大的提示词编辑框' })
  const restore = expanded.getByRole('button', { name: '恢复原始大小' })
  const input = assistant.getByRole('textbox', { name: '画布助手输入' })
  const expand = node.locator('[data-inline-expand]')
  const checkBounds = async () => {
    const boxes = await expanded.evaluate(mask => {
      const rect = el => el.getBoundingClientRect().toJSON()
      return { mask: rect(mask), panel: rect(mask.querySelector('section')),
        canvas: rect(document.querySelector('.generation-canvas-v2__stage')), chat: rect(document.querySelector('.canvas-assistant')),
        dock: document.querySelector('.workbench-generation').dataset.assistantDock }
    })
    for (const box of [boxes.mask, boxes.panel]) {
      assert.ok(box.left >= boxes.canvas.left - 1 && box.top >= boxes.canvas.top - 1 &&
        box.right <= Math.min(boxes.chat.left, boxes.canvas.right) + 1 &&
        box.bottom <= boxes.canvas.bottom + 1, JSON.stringify(boxes))
    }
    await restore.click({ trial: true })
    for (const handle of await expanded.locator('[data-resize-corner]').all()) await handle.click({ trial: true })
  }

  await ready.waitFor()
  await page.locator('.canvas-loading-overlay').waitFor({ state: 'detached' })
  await launcher.click({ trial: true })
  await dragTo(launcher, .72, .66)
  assert.equal(await assistant.count(), 0)
  assert.equal(await workspace.getAttribute('data-assistant-dock'), 'right')
  await launcher.click()
  await assistant.getByRole('button', { name: 'Hermes 模式' }).click()
  await expand.click()
  await checkBounds()
  const marker = '镜头结束时停留一秒。'
  const editor = expanded.locator('.ProseMirror')
  await editor.click()
  await editor.press('Control+End')
  await page.keyboard.insertText(marker)
  assert.ok((await editor.innerText()).includes(marker))
  const draft = '核对这一镜的资产引用'
  await input.click()
  await page.keyboard.insertText(draft)
  assert.equal(await input.inputValue(), draft)
  await input.press('Escape')
  assert.ok(await expanded.isVisible())
  await restore.click()
  await expanded.waitFor({ state: 'detached' })
  assert.ok((await node.innerText()).includes(marker))

  await assistant.getByRole('button', { name: '收起助手' }).click()
  await expand.click()
  await expanded.waitFor()
  await launcher.click()
  await checkBounds()
  assert.equal(await input.inputValue(), draft)
  const native = assistant.getByRole('button', { name: '选择本机智能体' })
  await native.click()
  await native.click()
  await assistant.getByRole('button', { name: 'WorkBuddy', exact: true }).click()
  await input.click()
  const nativeDraft = '帮我核对镜头 02 引用的人物和场景。'
  await page.keyboard.insertText(nativeDraft)
  assert.ok((await input.inputValue()).includes(nativeDraft))
  await checkBounds()

  const separator = await page.getByRole('separator', { name: '拖动调整助手宽度' }).boundingBox()
  const oldWidth = (await assistant.boundingBox()).width
  const startX = separator.x + separator.width / 2
  const startY = separator.y + separator.height / 2
  await page.mouse.move(startX, startY)
  await page.mouse.down()
  await page.mouse.move(startX - 180, startY, { steps: 12 })
  await page.mouse.up()
  await page.waitForFunction(width => document.querySelector('.canvas-assistant').getBoundingClientRect().width > width + 100, oldWidth)
  await checkBounds()
  await page.setViewportSize({ width: 1120, height: 800 })
  await checkBounds()
  assert.ok((await editor.innerText()).includes(marker))
  await restore.click()
  await expanded.waitFor({ state: 'detached' })
  assert.ok(await assistant.isVisible())

  const grip = assistant.locator('[data-assistant-grip]')
  async function dragTo(handle, x, y) {
    const box = await handle.boundingBox()
    const area = await workspace.boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(area.x + x * area.width, area.y + y * area.height, { steps: 12 })
    if (handle === launcher) {
      assert.equal(await preview.count(), 0)
      const moved = await launcher.boundingBox()
      const left = Math.max(0, Math.min(area.width - box.width, x * area.width - box.width / 2))
      const top = Math.max(0, Math.min(area.height - box.height, y * area.height - box.height / 2))
      assert.ok(Math.abs(moved.x - area.x - left) <= 2 && Math.abs(moved.y - area.y - top) <= 2, JSON.stringify({ moved, area, left, top }))
    } else {
      assert.ok(await preview.isVisible(), 'Dragging an open chat should preview its new bounds')
    }
    await page.mouse.up()
    assert.equal(await preview.count(), 0)
  }
  async function assertPlacement(dock, withEditor = true) {
    await page.waitForFunction(expected => document.querySelector('.workbench-generation').dataset.assistantDock === expected, dock)
    const boxes = await workspace.evaluate(el => {
      const rect = selector => el.querySelector(selector)?.getBoundingClientRect().toJSON()
      return { area: el.getBoundingClientRect().toJSON(), chat: rect('.canvas-assistant'),
        stage: rect('.generation-canvas-v2__stage'), editor: rect('[data-expanded-node-prompt] section'),
        input: rect('.canvas-assistant textarea'), grip: rect('[data-assistant-grip]'), send: rect('.canvas-assistant__send') }
    })
    const contains = (outer, inner) => inner.width > 0 && inner.height > 0 && inner.left >= outer.left - 1 &&
      inner.top >= outer.top - 1 && inner.right <= outer.right + 1 && inner.bottom <= outer.bottom + 1
    const separate = (a, b) => a.right <= b.left + 1 || b.right <= a.left + 1 || a.bottom <= b.top + 1 || b.bottom <= a.top + 1
    assert.ok(contains(boxes.area, boxes.chat), JSON.stringify(boxes))
    for (const control of [boxes.grip, boxes.input, boxes.send]) assert.ok(contains(boxes.chat, control), JSON.stringify(boxes))
    if (dock !== 'floating') assert.ok(separate(boxes.chat, boxes.stage), JSON.stringify(boxes))
    if (withEditor) {
      assert.ok(contains(boxes.stage, boxes.editor) && separate(boxes.chat, boxes.editor), JSON.stringify(boxes))
      await restore.click({ trial: true })
    }
    assert.ok((await input.inputValue()).includes(nativeDraft))
  }
  async function checkBottomLayout() {
    const actual = await assistant.evaluate(el => {
      const dock = el.closest('.workbench-generation').getBoundingClientRect()
      const grip = el.querySelector('[data-assistant-grip]').getBoundingClientRect()
      const actions = el.querySelector('.canvas-assistant__actions').getBoundingClientRect()
      const messages = el.querySelector('.canvas-assistant__messages').getBoundingClientRect()
      const composer = el.querySelector('.canvas-assistant__composer').getBoundingClientRect()
      const inputBox = el.querySelector('.canvas-assistant__composer-surface').getBoundingClientRect()
      const send = el.querySelector('.canvas-assistant__send').getBoundingClientRect()
      return { stacked: messages.bottom <= composer.top + 1, fits: el.scrollWidth <= el.clientWidth + 1,
        insets: [inputBox.left - dock.left, dock.right - inputBox.right, grip.left - dock.left, dock.right - actions.right],
        sendVisible: send.bottom <= el.getBoundingClientRect().bottom && send.right <= composer.right, height: el.clientHeight }
    })
    assert.ok(actual.fits && actual.stacked && actual.sendVisible, JSON.stringify(actual))
    assert.ok(actual.insets.every(inset => Math.abs(inset - 14) <= 1), JSON.stringify(actual))
    return actual.height
  }
  await assistant.getByRole('button', { name: '收起助手' }).click()
  await page.setViewportSize({ width: 1500, height: 950 })
  await expand.click()
  await launcher.click()
  for (const [dock, x, y] of [['left', .01, .5], ['bottom', .5, .99], ['top', .5, .01], ['floating', .56, .45], ['right', .99, .48]]) {
    await dragTo(grip, x, y)
    await assertPlacement(dock)
    if (dock === 'bottom') {
      const compactHeight = await checkBottomLayout()
      assert.ok(compactHeight < 120, 'One-line draft took ' + compactHeight + 'px')
      assert.ok(await native.locator('span').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
      await workspace.screenshot({ path: path.join(output, 'bottom-assistant.png') })
      await page.setViewportSize({ width: 2100, height: 950 })
      await checkBottomLayout()
      await page.setViewportSize({ width: 1500, height: 950 })
      const savedDraft = await input.inputValue()
      await input.fill('')
      assert.ok(await checkBottomLayout() <= compactHeight + 1, 'Clearing the draft must not open an extra row')
      assert.equal(await assistant.locator('.canvas-assistant__suggestions button').count(), 0)
      assert.equal(await assistant.locator('.canvas-assistant__idle-mark').isVisible(), false)
      await page.keyboard.insertText('核对镜头')
      assert.equal(await input.inputValue(), '核对镜头')
      assert.ok(await input.evaluate(el => el === document.activeElement))
      await input.fill(savedDraft + '\n' + '请核对这场戏的动作、场景和资产引用。\n'.repeat(55))
      assert.ok(await input.evaluate(el => el.scrollHeight > el.clientHeight))
      assert.ok(await checkBottomLayout() > compactHeight + 60)
      await input.fill(savedDraft)
      assert.ok(await checkBottomLayout() <= compactHeight + 1)
      await assistant.getByRole('button', { name: 'Hermes 模式' }).click()
      await assistant.getByText('上一镜结束时', { exact: false }).last().waitFor()
      assert.ok(await checkBottomLayout() > compactHeight + 80)
      assert.ok(await assistant.locator('.canvas-assistant__messages').evaluate(el => el.scrollHeight > el.clientHeight))
      await workspace.screenshot({ path: path.join(output, 'bottom-conversation.png') })
      await assistant.getByRole('button', { name: 'Skill', exact: true }).click()
      await assistant.getByRole('button', { name: '关闭 Skill 列表' }).click()
      await native.click()
      assert.equal(await input.inputValue(), savedDraft)
      const edge = workspace.getByRole('separator')
      const before = await assistant.boundingBox()
      const bar = await edge.boundingBox()
      await page.mouse.move(bar.x + bar.width / 2, bar.y + bar.height / 2)
      await page.mouse.down()
      await page.mouse.move(bar.x + bar.width / 2, bar.y - 65, { steps: 8 })
      await page.mouse.up()
      assert.ok((await assistant.boundingBox()).height > before.height + 50)
      await assertPlacement(dock)
      await native.click()
      const agents = assistant.getByRole('dialog', { name: '选择本机智能体' })
      await agents.getByRole('button').last().scrollIntoViewIfNeeded()
      await agents.getByRole('button', { name: 'WorkBuddy', exact: true }).click()
      await assistant.getByRole('button', { name: '会话历史' }).click()
      await assistant.getByRole('button', { name: '关闭历史' }).click()
      await page.setViewportSize({ width: 740, height: 650 })
      await assertPlacement(dock)
      await checkBottomLayout()
      await input.fill(savedDraft + '\n' + '继续核对视线衔接。\n'.repeat(24))
      await checkBottomLayout()
      await input.fill(savedDraft)
      await page.setViewportSize({ width: 1500, height: 950 })
    }
    if (dock === 'floating') {
      await page.setViewportSize({ width: 860, height: 580 })
      await assertPlacement(dock)
      await page.setViewportSize({ width: 1500, height: 950 })
    }
  }
  await restore.click()
  await dragTo(grip, .48, .35)
  await assertPlacement('floating', false)
  const first = await assistant.boundingBox()
  const corner = await workspace.getByRole('separator').boundingBox()
  await page.mouse.move(corner.x + corner.width / 2, corner.y + corner.height / 2)
  await page.mouse.down()
  await page.mouse.move(corner.x - 36, corner.y - 32, { steps: 8 })
  await page.mouse.up()
  const resized = await assistant.boundingBox()
  assert.ok(Math.abs(resized.x - first.x) <= 2 && Math.abs(resized.y - first.y) <= 2 && resized.width < first.width - 20, JSON.stringify({ first, resized, corner }))
  await dragTo(grip, .72, .66)
  const second = await assistant.boundingBox()
  assert.ok(Math.abs(second.x - first.x) > 20 || Math.abs(second.y - first.y) > 20)
  await page.setViewportSize({ width: 860, height: 580 })
  await assertPlacement('floating', false)
  const lastChat = await assistant.boundingBox()
  await assistant.getByRole('button', { name: '收起助手' }).click()
  await assistant.waitFor({ state: 'detached' })
  await dragTo(launcher, .01, .5)
  assert.equal(await assistant.count(), 0)
  const lastButton = await launcher.boundingBox()
  await launcher.click()
  await assertPlacement('floating', false)
  assert.deepEqual(await assistant.boundingBox(), lastChat)
  await grip.press('ArrowDown')
  await assertPlacement('bottom', false)
  await page.reload()
  await ready.waitFor()
  await workspace.waitFor()
  if (await workspace.getAttribute('data-assistant-state') === 'open') await assistant.getByRole('button', { name: '收起助手' }).click()
  await launcher.waitFor()
  await launcher.click({ trial: true })
  const restored = await launcher.boundingBox()
  assert.ok(Math.abs(restored.x - lastButton.x) <= 2 && Math.abs(restored.y - lastButton.y) <= 2, JSON.stringify({ lastButton, restored }))
  await launcher.click()
  await grip.waitFor()
  assert.equal(await workspace.getAttribute('data-assistant-dock'), 'bottom')
}
