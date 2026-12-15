import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

// One physical content area at three desktop display scales. CSS coordinates and the
// device pixel ratio both change, as they do when moving a window between monitors.
async function atDisplayScales(page, check) {
  const cdp = await page.context().newCDPSession(page)
  for (const scale of [1, 1.25, 1.5]) {
    const width = Math.floor(1024 / scale), height = Math.floor(575 / scale)
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false })
    assert.deepEqual(await page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio]), [width, height, scale])
    await check(scale)
  }
}

async function contained(element, region) {
  const box = await element.boundingBox()
  assert.ok(box && box.x >= region.x - 1 && box.y >= region.y - 1 &&
    box.x + box.width <= region.x + region.width + 1 && box.y + box.height <= region.y + region.height + 1,
  JSON.stringify({ box, region }))
}
async function reachable(control) {
  await control.scrollIntoViewIfNeeded()
  assert.ok(await control.evaluate(el => {
    const { x, y, width, height } = el.getBoundingClientRect()
    return width >= 18 && height >= 18 && el.contains(document.elementFromPoint(x + width / 2, y + height / 2))
  }), 'Control must receive pointer input inside its visible panel')
}

await withProductionFixture('tests/ux/canvas-native-assistant.fixture.tsx', 'assistant-panel-scale', async (page, { base }) => {
  await atDisplayScales(page, async () => {
    await page.goto(base + '?projectId=native-fixture')
    const panel = page.locator('.canvas-assistant')
    await panel.waitFor()
    const region = await panel.boundingBox()
    const skill = panel.getByRole('button', { name: 'Skill', exact: true })
    await skill.click()
    await contained(panel.getByRole('dialog', { name: '选择 Skill' }), region)
    await panel.getByRole('button', { name: '关闭 Skill 列表' }).click()
    const trigger = panel.getByRole('button', { name: '选择本机智能体' })
    if (await trigger.getAttribute('aria-pressed') !== 'true') await trigger.click()
    await trigger.click()
    const menu = panel.getByRole('dialog', { name: '选择本机智能体' })
    await contained(menu, region)
    await reachable(menu.getByRole('button').last())
    await page.keyboard.press('Escape')
    await panel.getByRole('button', { name: '会话历史' }).click()
    await contained(panel.getByRole('dialog', { name: '会话历史' }), region)
  })
})

await withProductionFixture('tests/ux/canvas-node-interactions.fixture.tsx', 'node-panel-scale', async (page, { base }) => {
  await atDisplayScales(page, async () => {
    await page.goto(base)
    const toolbar = page.locator('.node-image-toolbar[aria-hidden=false]').first()
    await toolbar.waitFor()
    // Dock a 280px pane while a node stays selected. The viewport itself doesn't resize.
    await page.locator('.workbench-shell').evaluate(el => { el.style.right = '280px' })
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    const stage = await page.locator('.generation-canvas-v2__stage').boundingBox()
    await contained(toolbar, stage)
    for (const button of await toolbar.getByRole('button').all()) await reachable(button)
    for (const trigger of await toolbar.locator('button[aria-haspopup=menu]').all()) {
      await trigger.click()
      const menu = toolbar.getByRole('menu')
      await contained(menu, stage)
      await reachable(menu.getByRole('menuitem').last())
      await page.keyboard.press('Escape')
    }
    // A position-only node move does not resize the stage or toolbar. Keep its controls
    // below the canvas navigation while the node remains visible along the top-left edge.
    await page.evaluate(() => window.interactionTest.canvas.getState().updateNode('node-0', { position: { x: 60, y: -30 } }))
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    await contained(toolbar, stage)
    for (const button of await toolbar.getByRole('button').all()) await reachable(button)
    await page.mouse.click(stage.x + 30, stage.y + stage.height - 70, { button: 'right' })
    const menu = page.locator('.generation-canvas-v2__context-node-menu')
    await menu.waitFor()
    await contained(menu, stage)
    await reachable(menu.getByRole('menuitem').last())
  })
})

await withProductionFixture('tests/ux/asset-browser-dialog.fixture.tsx', 'asset-picker-scale', async (page, { base }) => {
  await atDisplayScales(page, async () => {
    await page.goto(base + '?reference')
    await page.getByRole('button', { name: '加参考', exact: true }).click()
    const viewport = await page.evaluate(() => ({ x: 0, y: 0, width: innerWidth, height: innerHeight }))
    const picker = page.getByTestId('asset-picker')
    await contained(picker, viewport)
    const browse = picker.getByRole('button', { name: '浏览全部素材' })
    await reachable(browse)
    await browse.click()
    const dialog = page.locator('[data-asset-browser-dialog]')
    await contained(dialog, viewport)
    await reachable(dialog.locator('header button').last())
    await reachable(dialog.locator('footer button').last())
  })
})
console.log('PASS canvas assistant, node toolbar and menus, asset picker and full browser at 100%, 125%, 150%')
