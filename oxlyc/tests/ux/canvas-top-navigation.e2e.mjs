import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-top-navigation.fixture.tsx', 'canvas-top-navigation', async (page, { base, output }) => {
  const samples = []
  const nav = page.locator('.canvas-category-navigation')
  const categories = page.locator('.canvas-category-items')
  async function check(label, overlay = false) {
    await page.waitForTimeout(350)
    await nav.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished.catch(() => {}))))
    const scene = await page.locator('.canvas-scene-switcher').boundingBox()
    const bounds = await nav.boundingBox()
    const main = await page.locator('.generation-canvas-v2__main').boundingBox()
    const actions = await page.locator('.canvas-category-actions').boundingBox()
    const assistant = await page.locator('.workbench-generation__ai').boundingBox()
    assert.ok(Math.abs(bounds.y - main.y - 8) < 1, `${label}: categories stay at the top (offset ${bounds.y - main.y})`)
    assert.ok(scene.x + scene.width + 10 <= bounds.x, `${label}: scene controls don't overlap`)
    assert.ok(bounds.x + bounds.width <= main.x + main.width - 15, `${label}: inside canvas`)
    assert.ok(actions.x + actions.width <= bounds.x + bounds.width + 1, `${label}: management remains accessible`)
    if (overlay) assert.ok(bounds.x + bounds.width + 10 <= assistant.x, `${label}: capsule has its own space`)
    else {
      assert.ok(main.width >= 559, `${label}: resizing cannot squeeze away the canvas`)
      const panel = await page.locator('.canvas-assistant').boundingBox()
      assert.ok(panel.width <= assistant.width + 1, `${label}: assistant contents fit the narrower dock`)
    }
    samples.push({ label, scene, bounds, main, assistant })
  }
  for (const theme of ['dark', 'light']) {
    await page.setViewportSize({ width: 1500, height: 850 })
    await page.goto(`${base}/?theme=${theme}`)
    await nav.waitFor()
    await check(`${theme}: expanded`)
    assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-mantine-color-scheme')), theme)
    const handle = await page.getByRole('separator').boundingBox()
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
    await page.mouse.down(); await page.mouse.move(handle.x - 260, handle.y + handle.height / 2, { steps: 12 }); await page.mouse.up()
    await check(`${theme}: widened assistant`)
    await page.screenshot({ path: path.join(output, `${theme}-wide-assistant.png`) })
    await page.setViewportSize({ width: 900, height: 720 })
    await check(`${theme}: narrow expanded`)
    await page.screenshot({ path: path.join(output, `${theme}-narrow.png`) })
    await page.getByRole('button', { name: '收起画布助手', exact: true }).click()
    await check(`${theme}: collapsed`, true)
    await page.screenshot({ path: path.join(output, `${theme}-collapsed.png`) })
    await page.getByRole('button', { name: '展开画布助手', exact: true }).click()
    await check(`${theme}: reopened`)
  }
  // Long scene names, overflow categories and keyboard access after resizing.
  await page.evaluate(() => {
    const { workbench, project } = window.navigationTest
    project.setState({ canvases: [{ id: 'main', name: '这是一个很长的场次名称用于布局检查' }] })
    for (let i = 1; i <= 12; i++) workbench.getState().addCategory(`自定义分类 ${i}`)
    const last = workbench.getState().categories.at(-1)
    workbench.getState().setActiveCategoryId(last.id)
  })
  await check('overflow expanded')
  assert.ok(await categories.evaluate(el => el.scrollWidth > el.clientWidth))
  const selected = categories.locator('[aria-pressed=true]')
  await selected.focus()
  const selectedBox = await selected.boundingBox(), clip = await categories.boundingBox()
  assert.ok(selectedBox.x >= clip.x - 1 && selectedBox.x + selectedBox.width <= clip.x + clip.width + 1, 'active custom category remains visible')
  await page.locator('.canvas-category-actions button').last().click()
  const manager = await page.locator('.canvas-category-manager').boundingBox()
  assert.ok(manager.x >= 0 && manager.x + manager.width <= 900, 'management popover stays in the window')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '收起画布助手', exact: true }).click()
  await page.setViewportSize({ width: 600, height: 720 })
  await check('small collapsed with long scene and categories', true)
  await page.screenshot({ path: path.join(output, 'custom-categories.png') })
  // The results/audio boards still occupy the full canvas, rather than a toolbar-sized container.
  await page.setViewportSize({ width: 1300, height: 800 })
  await categories.getByRole('button', { name: '成果', exact: true }).click()
  const board = page.locator('[data-canvas-orb-board]')
  await board.waitFor()
  assert.deepEqual(await board.boundingBox(), await page.locator('.generation-canvas-v2__main').boundingBox())
  await categories.getByRole('button', { name: '角色', exact: true }).click()
  assert.equal(await board.count(), 0)
  // The animated highlight follows real button positions, even with a scrolled
  // category list. Neither the buttons nor their original hit targets should move.
  const geometry = () => categories.locator('button').evaluateAll(buttons =>
    buttons.map(button => [button.offsetLeft, button.offsetWidth, button.offsetHeight]))
  const classicGeometry = await geometry()
  const palette = page.locator('[data-canvas-appearance-trigger]')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await palette.click()
  await page.locator('[data-canvas-theme-option=flow]').check()
  await page.keyboard.press('Escape')
  assert.deepEqual(await geometry(), classicGeometry)
  const layer = nav.locator('.category-flow')
  const orbit = layer.locator('.category-flow__current canvas')
  const checkOrbit = async moving => {
    await nav.locator('.category-flow[data-located][data-moving="' + moving + '"]').waitFor()
    const changed = await orbit.evaluate(async surface => {
      await new Promise(requestAnimationFrame)
      const before = surface.toDataURL()
      await new Promise(resolve => setTimeout(resolve, 300))
      return before !== surface.toDataURL()
    })
    assert.equal(changed, moving, 'the real orbit follows the motion preference at this size')
  }
  const checkCenter = async () => {
    await page.waitForFunction(() => {
      const light = document.querySelector('.category-flow__current')?.getBoundingClientRect()
      const icon = document.querySelector('.canvas-category-item[aria-pressed=true] .canvas-category-orb')?.getBoundingClientRect()
      return light && icon && Math.abs(light.x + light.width / 2 - icon.x - icon.width / 2) < 1
    })
    assert.equal(await layer.evaluate(el => getComputedStyle(el).pointerEvents), 'none')
  }
  await checkCenter()
  await checkOrbit(true)
  await page.setViewportSize({ width: 620, height: 720 })
  await categories.getByRole('button', { name: '自定义分类 12', exact: true }).click()
  await checkCenter()
  await check('flow: compact with custom categories', true)
  await checkOrbit(true)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await checkOrbit(false)
  await page.setViewportSize({ width: 1300, height: 800 })
  await categories.getByRole('button', { name: '场景', exact: true }).click()
  await checkCenter()
  await page.screenshot({ path: path.join(output, 'flow-light.png') })
  await palette.click()
  await page.locator('[data-canvas-theme-option=classic]').check()
  await page.keyboard.press('Escape')
  assert.equal(await layer.count(), 0)
  assert.equal(await page.evaluate(() => window.navigationTest.audit.generationRequests), 0)
  fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify({ samples, generationRequests: 0 }, null, 2))
  console.log('PASS: stable top navigation, drag resize, collapse/reopen, two themes, custom overflow and results board; no generation')
}, { vite: true })
