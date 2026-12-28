import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-pet-model-settings', async (page, { base, output }) => {
  page.setDefaultTimeout(10000)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc.canvas-pet.v1', 'true')
    localStorage.setItem('oxlyc.pet-dialog-size.v1', JSON.stringify({ width: 416, height: 564 }))
  })
  const panel = page.locator('[data-pet-chat]')
  const settings = panel.getByRole('button', { name: '模型设置', exact: true })
  const popup = page.getByRole('dialog', { name: '模型设置', exact: true })
  for (const theme of ['dark', 'light']) {
    await page.goto(base + '?theme=' + theme)
    await page.locator('[data-viewport-ready=true]').waitFor()
    await page.evaluate(() => {
      window.oxlycDesktop.nativeCanvas.models = async agent => ({
        installed: true, loggedIn: true, message: '', models: [agent === 'codex'
          ? { id: 'astra', name: 'GPT-6.3-Astra', isDefault: true, reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent'], defaultReasoningEffort: 'medium' }
          : { id: 'minimax', name: 'MiniMax Code', isDefault: true, reasoningEfforts: ['default', 'low', 'medium', 'high', 'xhigh', 'max'],
            defaultReasoningEffort: 'default', contextWindow: { options: [400000, 1000000], defaultTokens: 400000 } }],
      })
    })
    await page.locator('[data-canvas-pet]').dblclick()
    await panel.locator('[data-pet-agent]').waitFor()
    for (const name of ['Codex', 'MiniMax Code']) {
      await panel.locator('[data-pet-agent]').click()
      await panel.locator('[data-pet-picker]').getByRole('button', { name, exact: true }).click()
      await settings.click()
      if (name === 'Codex') {
        await popup.getByRole('button', { name: '极致', exact: true }).click()
        assert.equal(await popup.getByRole('combobox').count(), 0)
      } else {
        await popup.getByRole('combobox', { name: '上下文窗口' }).selectOption('1000000')
        await popup.getByRole('button', { name: '低', exact: true }).click()
      }
      await page.mouse.move(10, 10)
      const box = await panel.boundingBox()
      const menu = await popup.boundingBox()
      const composer = await panel.locator('.canvas-assistant__composer').boundingBox()
      assert.ok(menu.x >= box.x && menu.x + menu.width <= box.x + box.width)
      assert.ok(menu.y >= box.y && menu.y + menu.height < composer.y)
      assert.ok(await popup.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
      await panel.screenshot({ path: path.join(output, theme + '-' + name.split(' ')[0] + '.png') })
      await page.keyboard.press('Escape')
      assert.ok(await settings.evaluate(el => document.activeElement === el))
    }
  }
  console.log('PASS floating assistant model controls: bounded position, genuine effort and context options, keyboard focus')
})
