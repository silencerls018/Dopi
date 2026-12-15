import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

// Simulate job events in the isolated canvas store. No model requests or user projects.
await withProductionFixture('tests/ux/canvas-node-interactions.fixture.tsx', 'canvas-work-dots', async (page, { base, output }) => {
  await page.setViewportSize({ width: 1420, height: 900 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto(base)
  const overlay = '.generation-canvas-v2-node__generating-overlay'
  const image = page.locator('[data-node-id="node-0"][data-kind="image"]').locator(overlay)
  const video = page.locator('[data-node-id="node-1"][data-kind="video"]').locator(overlay)
  const pattern = '.work-dot-matrix[data-pattern="heart"]'
  const start = async preference => {
    if (preference) {
      await page.evaluate(value => localStorage.setItem('oxlyc.work-dot-matrix.v1', JSON.stringify(value)), preference)
      await page.reload()
    }
    await page.locator('[data-node-id="node-0"]').waitFor()
    await page.evaluate(() => {
      const state = window.interactionTest.canvas.getState()
      state.clearSelection()
      const progress = { phase: 'generating', updatedAt: Date.now() }
      state.updateNode('node-0', { status: 'running', result: undefined, progress: { ...progress, message: '正在生成图片' } })
      state.updateNode('node-1', { kind: 'video', title: '视频', status: 'running', result: undefined, progress: { ...progress, message: '正在生成视频' } })
    })
    await Promise.all([image.waitFor(), video.waitFor()])
  }
  const checkMotion = async playing => {
    await page.waitForFunction(({ selector, playing }) => {
      const marks = [...document.querySelectorAll(selector)]
      return marks.length === 2 && marks.every(mark => (mark.getAnimations({ subtree: true }).length > 0) === playing)
    }, { selector: `${overlay} ${pattern}`, playing })
    for (const target of [image, video]) {
      assert.ok(await target.locator(pattern).isVisible())
      assert.equal(await target.locator('[data-dot-kind="loading"]').count(), 0)
    }
  }

  await start()
  for (const target of [image, video]) {
    assert.equal(await target.locator('[data-expression]').count(), 6)
    assert.equal(await target.locator('.work-dot-matrix').count(), 0)
  }
  const heart = { mode: 'pattern', style: 'heart' }
  await start(heart)
  await checkMotion(true)
  assert.equal(await page.locator('.generation-node-invitation').count(), 0, 'No empty-state messages behind the active marks')
  assert.equal(await page.locator('style#work-dot-keyframes-heart').count(), 1, 'Batch generation shares animation definitions')
  await page.screenshot({ path: path.join(output, 'generating.png'), animations: 'disabled' })
  await page.evaluate(() => window.interactionTest.setCanvasPerformanceMode(true))
  await checkMotion(false)
  await page.evaluate(() => window.interactionTest.setCanvasPerformanceMode(false))
  await checkMotion(true)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await checkMotion(false)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await checkMotion(true)

  const update = (id, status, progress) => page.evaluate(({ id, status, progress }) => {
    window.interactionTest.canvas.getState().updateNode(id, {
      status, progress: progress && { ...progress, updatedAt: Date.now() },
      error: status === 'error' ? '测试任务已失败' : undefined,
    })
  }, { id, status, progress })
  await update('node-0', 'queued')
  await update('node-1', 'running', { phase: 'downloading', message: '正在下载' })
  await image.locator('[data-dot-kind="coffee"]').waitFor()
  await video.locator('[data-dot-kind="download"]').waitFor()
  assert.equal(await page.locator(`${overlay} .work-dot-matrix`).count(), 0)

  // Zero is real progress too. It must not fall through to the indeterminate animation.
  const ring = image.locator('circle[stroke-dashoffset]')
  await update('node-0', 'running', { phase: 'comfyui-node', percent: 0, message: '0%' })
  const initial = Number(await ring.getAttribute('stroke-dashoffset'))
  await update('node-0', 'running', { phase: 'comfyui-node', percent: 75, message: '75%' })
  await image.getByText('75%', { exact: true }).waitFor()
  assert.ok(Number(await ring.getAttribute('stroke-dashoffset')) < initial)
  assert.equal(await image.locator('.work-dot-matrix').count(), 0)
  assert.ok(await image.getByRole('button').isVisible(), 'Progress still allows cancellation')

  await start({ ...heart, enabled: false })
  await checkMotion(false)
  await update('node-0', 'success')
  await update('node-1', 'error')
  await Promise.all([image.waitFor({ state: 'detached' }), video.waitFor({ state: 'detached' })])
  assert.equal(await page.locator('[data-node-id="node-1"][data-status="error"]').count(), 1)
  assert.equal(await page.evaluate(() => window.interactionTest.audit.generationRequests), 0)
})
