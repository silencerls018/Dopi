import assert from 'node:assert/strict'

export async function verifyDramaImagePreview({ page, lib, trigger, hoverPosition, url, projectId, closeKey = 'Escape', exerciseViewer = false, screenshot }) {
  const viewer = page.locator('.image-preview-dialog[role="dialog"]')
  const image = viewer.locator('.image-preview-dialog__image')
  const state = () => page.evaluate(async id => {
    const { revision } = await window.oxlycDesktop.dramaAssets.read(id)
    const main = document.querySelector('.generation-canvas-v2__canvas')
    const board = document.querySelector('.drama-board')
    return { revision, main: getComputedStyle(main).transform, board: getComputedStyle(board.querySelector('.drama-plane')).transform,
      scrollX: board.scrollLeft, scrollY: board.scrollTop }
  }, projectId)

  await trigger.hover(hoverPosition && { position: hoverPosition })
  const before = await state()
  await page.keyboard.press('Space')
  await viewer.waitFor()
  await image.evaluate(async img => { await img.decode() })
  assert.equal(await image.getAttribute('src'), url, 'preview displays the original local image')
  if (exerciseViewer) {
    const surface = viewer.locator('.image-preview-dialog__surface')
    const rect = await surface.boundingBox()
    assert.ok(rect)
    const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2
    assert.ok(await surface.evaluate((el, point) => el.contains(document.elementFromPoint(point.x, point.y)), { x, y }), 'viewer receives input above the native library dialog')
    const fit = await image.boundingBox()
    await page.mouse.move(x, y)
    await page.mouse.wheel(0, -240)
    await page.waitForFunction(width => document.querySelector('.image-preview-dialog__image')?.getBoundingClientRect().width > width * 1.1, fit.width)
    const enlarged = await image.boundingBox()
    await page.mouse.down()
    await page.mouse.move(x + 42, y + 26, { steps: 5 })
    await page.mouse.up()
    const moved = await image.boundingBox()
    assert.ok(Math.abs(moved.x - enlarged.x - 42) < 1 && Math.abs(moved.y - enlarged.y - 26) < 1, 'enlarged image follows the drag')
    await viewer.getByRole('button', { name: '适应窗口', exact: true }).click()
    const reset = await image.boundingBox()
    for (const key of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(fit[key] - reset[key]) < 1, 'fit restores ' + key)
    if (screenshot) await page.screenshot({ path: screenshot })
  }
  await page.keyboard.press(closeKey)
  await viewer.waitFor({ state: 'detached' })
  assert.ok(await lib.isVisible())
  assert.deepEqual(await state(), before, 'preview preserves both canvases and leaves the saved library untouched')
}
