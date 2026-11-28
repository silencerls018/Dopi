import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/inline-node-composer.fixture.tsx', 'inline-node-stability', async (page, { base }) => {
  await page.setViewportSize({ width: 1560, height: 980 })
  await page.goto(base)
  await page.locator('[data-inline-composer]').first().waitFor()
  for (const pinned of [true, false]) {
    await page.evaluate(() => window.inlineTest.canvas.getState().selectNode('node-0'))
    const pin = page.locator('[data-node-id="node-0"] [data-node-composer-pin]')
    if (await pin.getAttribute('aria-pressed') !== String(pinned)) await pin.click()
    for (const id of ['node-0', 'node-1']) {
      for (const prompt of ['', '第一行文字。\n第二行文字。\n第三行文字。\n', '很长的提示词 Long prompt。'.repeat(100)]) {
        await page.evaluate(({ id, prompt }) => {
          const store = window.inlineTest.canvas.getState()
          store.selectNode('')
          store.updateNode(id, { prompt })
        }, { id, prompt })
        await page.waitForTimeout(80)
        const samples = await page.evaluate(async id => {
          const root = document.querySelector(`[data-node-id="${id}"]`)
          const samples = []
          const measure = () => {
            const card = root.querySelector('[data-inline-composer]')
            if (!card) return
            const text = card.querySelector('.ProseMirror, .node-inline-composer__prompt-preview')
            if (!text) return
            const style = getComputedStyle(text)
            samples.push({ height: card.getBoundingClientRect().height, font: [style.fontSize, style.fontWeight, style.lineHeight, style.color].join('|'), textHeight: text.getBoundingClientRect().height, html: text.innerHTML })
          }
          measure()
          window.inlineTest.canvas.getState().selectNode(id)
          const start = performance.now()
          while (performance.now() - start < 1100) {
            await new Promise(requestAnimationFrame)
            measure()
          }
          return samples
        }, id)
        const heights = samples.map(sample => sample.height)
        assert.ok(Math.max(...heights) - Math.min(...heights) <= 1, JSON.stringify({ pinned, id, prompt: prompt.length, samples: [samples[0], samples.at(-1)] }))
        assert.equal(new Set(samples.map(sample => sample.font)).size, 1, JSON.stringify({ pinned, id, fonts: [...new Set(samples.map(sample => sample.font))] }))
        await page.locator(`[data-node-id="${id}"] .ProseMirror`).waitFor()
      }
    }
  }
  console.log('Selection stability: 12 image/video pinned/floating transitions passed, including the first second of editor loading.')
})
