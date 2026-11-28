import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture(
  'tests/ux/canvas-loading.fixture.tsx',
  'canvas-hidden-opening',
  async (page, { base, output }) => {
    await page.goto(base)
    await page.waitForFunction(() => !!window.loadingTest && !document.querySelector('.canvas-loading-overlay'))
    for (const performanceMode of [false, true]) {
      for (const viewportKind of ['remembered', 'new', 'collapsed']) {
        await page.evaluate((performanceMode) => {
          window.loadingTest.setCanvasPerformanceMode(performanceMode)
          document.getElementById('root').hidden = true
          window.loadingTest.load('text')
          const state = window.loadingTest.canvas.getState()
          const template = state.nodes[0]
          state.restoreSnapshot({
            nodes: Array.from({ length: 20 }, (_, i) => ({
              ...template,
              id: `grid-${i}`,
              title: `节点 ${i + 1}`,
              position: { x: (i % 4) * 500, y: Math.floor(i / 4) * 400 },
              size: { width: 400, height: 250 },
            })),
            edges: [],
            groups: [],
            selectedNodeIds: [],
          })
        }, performanceMode)
        await page.evaluate((viewportKind) => {
          if (viewportKind === 'new') window.loadingTest.workbench.setState({ categoryViewports: {} })
          if (viewportKind === 'collapsed')
            window.loadingTest.workbench.setState({ categoryViewports: { shots: { zoom: 0, offset: { x: 0, y: 0 } } } })
        }, viewportKind)
        // Project/library/BOT slots may remain hidden well beyond the auto-fit delay.
        await page.waitForTimeout(900)
        const hiddenTransform = await page.locator('.generation-canvas-v2__canvas').getAttribute('style')
        assert.equal(
          await page.locator('.generation-canvas-v2').getAttribute('data-viewport-ready'),
          null,
          'hidden layout must not complete viewport initialization',
        )
        await page.evaluate(() => {
          document.getElementById('root').hidden = false
        })
        await page.waitForFunction(() => document.querySelector('.generation-canvas-v2__stage')?.clientWidth > 0)
        await page.waitForFunction(() => !document.querySelector('.canvas-loading-overlay'))
        const state = await page.evaluate(() => {
          const layer = document.querySelector('.generation-canvas-v2__canvas')
          const scale = new DOMMatrix(getComputedStyle(layer).transform).a
          const nodes = [...document.querySelectorAll('.generation-canvas-v2__stage [data-node-id]')]
          return {
            scale,
            count: nodes.length,
            painted: nodes.filter((node) => {
              const rect = node.getBoundingClientRect()
              return rect.width > 0 && rect.height > 0
            }).length,
            loading: !!document.querySelector('.canvas-loading-overlay'),
          }
        })
        console.log(JSON.stringify({ performanceMode, viewportKind, hiddenTransform, ...state }))
        assert.equal(await page.locator('[data-minimap-node-count]').getAttribute('data-minimap-node-count'), '20')
        await page.screenshot({
          path: path.join(output, `reopened-${performanceMode ? 'performance' : 'normal'}-${viewportKind}.png`),
        })
        assert.ok(state.scale > 0, 'a project opened in a hidden workspace must keep a positive zoom')
        assert.ok(state.painted > 0, 'the first visible viewport must show node surfaces')
        assert.equal(state.loading, false)
        if (viewportKind === 'remembered') assert.equal(state.scale, 0.7, 'preserve a valid remembered viewport')
      }
    }
  },
)
