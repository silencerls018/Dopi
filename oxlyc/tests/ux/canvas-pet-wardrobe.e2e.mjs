// node tests/ux/canvas-pet-wardrobe.e2e.mjs
/* global window, document */
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-pet-wardrobe', async (page, { base, output }) => {
  page.setDefaultTimeout(11000)
  await page.setViewportSize({ width: 1360, height: 840 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addInitScript(() => { localStorage.setItem('oxlyc.canvas-pet.v1', 'true') })
  await page.goto(base)
  await page.locator('[data-viewport-ready="true"]').waitFor()
  const actor = page.locator('[data-canvas-pet]')
  const chat = page.locator('[data-pet-chat]')
  const input = page.getByRole('textbox', { name: '画布助手输入' })
  const send = chat.getByRole('button', { name: '发送', exact: true })
  const stage = (phase, action) => {
    const move = action ? `[data-work-action="${action}"]` : '[data-work-action]:not([data-work-action="walk"])'
    return page.locator(`[data-pet-work="${phase}"]${move} canvas[data-pet-rig="ready"]`).waitFor()
  }
  const work = async (name, label, cue) => {
    await page.evaluate(({ name, label }) => window.petTest.emit({ type: 'canvas-activity',
      activity: { id: name, toolName: name, label, status: 'running', startedAt: Date.now() } }), { name, label })
    await chat.locator('.pet-dialog__title').getByText(label, { exact: true }).waitFor()
    await stage('reading')
    assert.equal(await actor.getAttribute('data-pet-cue'), cue)
  }
  await actor.dblclick()
  const seen = new Set()
  for (let i = 0; i < 4; i++) {
    await input.fill('为画面准备一个拍摄方案 ' + i)
    await send.click()
    await stage('thinking')
    const current = await actor.getAttribute('data-pet-outfit')
    assert.ok(current && !seen.has(current))
    seen.add(current)
    await input.focus()
    await work('oxlyc_read_chat_attachment', '读附件', 'attachment')
    assert.equal(await actor.getAttribute('data-pet-outfit'), current)
    await work('oxlyc_find_canvas_nodes', '查找节点', 'find')
    assert.equal(await actor.getAttribute('data-pet-outfit'), current)
    const sig = await actor.locator('canvas[data-pet-rig="ready"]').evaluate(el => {
      const pixels = el.getContext('2d').getImageData(0, 0, el.width, el.height).data
      let count = 0
      for (let j = 3; j < pixels.length; j += 4) if (pixels[j] > 120) count++
      return count / (el.width * el.height)
    })
    assert.ok(sig > .24 && sig < .95, 'Character has a visible body and transparent margins')
    await page.screenshot({ path: path.join(output, current + '.png'), clip: await actor.boundingBox() })
    assert.ok(await input.evaluate(el => el === document.activeElement))
    if (!i) {
      await stage('reading', 'walk')
      assert.equal(await actor.getAttribute('data-pet-outfit'), current)
      // A moving button or a two-cell loop can both look like skating.
      // Sample the actual foot silhouettes in local coordinates mid-walk.
      const steps = await actor.locator('canvas.pet-walk').evaluate(async el => {
        const ctx = el.getContext('2d')
        const silhouettes = new Set()
        for (let i = 0; i < 10 && el.isConnected; i++) {
          await new Promise(resolve => setTimeout(resolve, 36))
          const pixels = ctx.getImageData(0, el.height - 17, el.width, 17).data
          let mask = ''
          for (let a = 3; a < pixels.length; a += 4) mask += pixels[a] > 128 ? '1' : '0'
          if (mask.includes('1')) silhouettes.add(mask)
        }
        return silhouettes.size
      })
      assert.ok(steps >= 4, 'The legs must pass through intermediate positions while walking')
    }
    await page.evaluate(() => window.petTest.finish('方案已写好'))
    await stage('done', 'happy')
    assert.equal(await actor.getAttribute('data-pet-outfit'), current)
    assert.equal(await actor.getAttribute('data-pet-cue'), null)
  }
  assert.deepEqual([...seen].sort(), ['berry', 'denim', 'lilac', 'mint'])
  assert.deepEqual(await page.evaluate(() => [window.petTest.requests.length, window.petTest.generated]), [4, 0])
  console.log('PASS four work outfits, same-phase tool switches, painted sprites, walking, delivery, no extra requests')
})
