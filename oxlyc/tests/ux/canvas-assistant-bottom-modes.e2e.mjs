import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-native-assistant.fixture.tsx', 'canvas-assistant-bottom-modes', async (page, { base, output }) => {
  page.setDefaultTimeout(8000)
  const header = page.locator('.canvas-assistant__header')
  const grip = header.locator('[data-assistant-grip]')
  const modes = header.locator('.canvas-assistant__mode-switch')
  const button = name => header.getByRole('button', { name, exact: true })
  const picker = header.getByRole('dialog', { name: '选择本机智能体' })

  async function show(theme, direct) {
    await page.setViewportSize({ width: 1150, height: 820 })
    await page.goto(base + '?theme=' + theme + (direct ? '&direct=1' : ''))
    await grip.waitFor()
    // The fixture renders the real assistant without mounting the canvas theme picker.
    for (const css of ['canvasThemePicker', 'flowTheme']) {
      await page.addStyleTag({ path: 'src/workbench/generationCanvas/styles/' + css + '.css' })
    }
    await grip.press('ArrowDown')
    await page.locator('[data-assistant-dock="bottom"] .canvas-assistant__header').waitFor()
    await page.evaluate(() => document.fonts.ready)
  }

  async function check(width, count = 3) {
    await page.setViewportSize({ width, height: 820 })
    const layout = await header.evaluate(el => {
      const rect = node => {
        const { left, right, top, bottom, height } = node.getBoundingClientRect()
        return { left, right, top, bottom, height, overflow: node.scrollWidth - node.clientWidth }
      }
      const buttons = [...el.querySelectorAll('.canvas-assistant__mode-switch button')]
      return { head: rect(el), actions: rect(el.querySelector('.canvas-assistant__actions')),
        grip: rect(el.querySelector('[data-assistant-grip]')), modes: buttons.map(rect),
        label: rect(el.querySelector('.canvas-assistant__native-mode-main span')),
        hits: buttons.every(button => {
          const { left, right, top, bottom } = rect(button)
          return button.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2))
        }) }
    })
    const info = JSON.stringify({ width, ...layout })
    const { head, actions, grip, modes: boxes } = layout
    assert.equal(boxes.length, count, info)
    assert.ok(layout.hits && head.overflow <= 1 && grip.right <= actions.left, info)
    for (const [i, box] of boxes.entries()) {
      assert.equal(box.top, boxes[0].top, info)
      assert.ok(box.height >= 32 && box.overflow <= 1 && box.bottom <= head.bottom, info)
      assert.ok(box.left >= (i ? boxes[i - 1].right : 0) && box.right <= head.right, info)
    }
    if (width >= 700) {
      assert.ok(head.height <= 46 && boxes[0].left > grip.right && boxes.at(-1).right < actions.left, info)
    } else {
      assert.ok(boxes[0].top > actions.bottom && boxes[0].top > grip.bottom, info)
    }
    if (width >= 340) assert.ok(layout.label.overflow <= 1, info)
    assert.equal(await modes.locator('button[aria-pressed="true"]').count(), 1)
    return boxes.map(b => b.left)
  }

  for (const theme of ['dark', 'light']) {
    await show(theme, true)
    for (const shell of ['classic', 'flow']) {
      await page.locator('.workbench-shell').evaluate((el, value) => { el.dataset.canvasShell = value }, shell)
      await button('Hermes 模式').click()
      const positions = await check(1150)
      await button('Dopi API').click()
      assert.deepEqual(await check(1150), positions)
      await button('选择本机智能体').click()
      assert.deepEqual(await check(1150), positions)
      await page.mouse.move(0, 0)
      await header.screenshot({ path: path.join(output, shell + '-' + theme + '.png') })
      await button('选择本机智能体').click()
      await picker.waitFor()
      const menu = await picker.boundingBox()
      assert.ok(menu.y >= 0 && menu.y + menu.height <= (await header.boundingBox()).y)
      if (await page.evaluate(() => CSS.supports('left', 'anchor(--bottom-agent center)'))) {
        const trigger = await button('选择本机智能体').boundingBox()
        assert.ok(Math.abs(menu.x + menu.width / 2 - trigger.x - trigger.width / 2) < 2, JSON.stringify({ menu, trigger }))
      }
      await page.keyboard.press('Escape')
      await picker.waitFor({ state: 'hidden' })
      assert.ok(await button('选择本机智能体').evaluate(el => el === document.activeElement))
    }
    await button('选择本机智能体').click()
    await picker.getByRole('button', { name: 'MiniMax Code', exact: true }).click()
    await modes.getByText('MiniMax Code').waitFor()
    for (const width of [3350, 2233, 1440, 700, 680, 500, 340, 320, 280]) await check(width)
    await grip.press('ArrowRight')
    await page.locator('[data-assistant-dock="right"] .canvas-assistant__header').waitFor()
    assert.equal(await header.locator('.canvas-assistant__bottom-only:visible').count(), 0)
  }
  await show('dark', false)
  await check(1024, 2)
  await check(320, 2)
  console.log('PASS bottom dock modes, responsive layout, colors, keyboard selection, and legacy hosts')
})
