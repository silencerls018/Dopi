import assert from 'node:assert/strict'

// Measure real hit targets in screen coordinates, independently of the drawn waveform.
export async function checkCanvasSeekBand(page, card) {
  const slider = card.getByRole('slider')
  const audio = card.locator('audio')
  const label = card.locator('.audio-waveform-hover-time')
  const check = async () => {
    const box = await slider.boundingBox()
    const x = box.x + box.width / 2, y = box.y + box.height / 2
    for (const side of [-1, 1]) {
      await page.mouse.move(x, y + side * 5)
      await label.waitFor({ timeout: 2000 })
      assert.match(await label.innerText(), /^\d+:\d\d\.\d{3}$/)
      await page.mouse.move(x, y + side * 9)
      await label.waitFor({ state: 'hidden', timeout: 2000 })
      assert.equal(await card.locator('.audio-waveform-glow').isVisible(), true)
    }
    return { x, y }
  }
  await check()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await slider.evaluate(el => {
    const box = el.getBoundingClientRect()
    for (let i = 0; i < 9; i++) el.dispatchEvent(new WheelEvent('wheel', {
      ctrlKey: true, deltaY: -120, bubbles: true, cancelable: true,
      clientX: box.x + box.width / 2, clientY: box.y + box.height / 2,
    }))
  })
  await page.waitForFunction(el => Math.abs(el.getBoundingClientRect().height - 108) < 1,
    await slider.elementHandle(), { timeout: 3500 })
  const { x, y } = await check()
  const initial = await card.boundingBox()
  // Start just inside the central band, then leave it without losing the seek.
  await page.mouse.move(x, y - 5)
  await page.mouse.down()
  await page.mouse.move(x + 72, y + 65, { steps: 8 })
  await page.mouse.up()
  const fraction = .5 + 72 / (await slider.boundingBox()).width
  const time = await audio.evaluate(el => el.currentTime / el.duration)
  assert.ok(Math.abs(time - fraction) < .005)
  assert.deepEqual(await card.boundingBox(), initial)
  // Start just outside, cross the center and move the card without seeking.
  await page.mouse.move(x, y + 9)
  await page.mouse.down()
  await page.mouse.move(x + 42, y - 21, { steps: 8 })
  await page.mouse.up()
  await page.waitForFunction(([el, x, y]) => {
    const box = el.getBoundingClientRect()
    return Math.abs(box.x - x - 42) < 2 && Math.abs(box.y - y + 30) < 2
  }, [await card.elementHandle(), initial.x, initial.y], { timeout: 3000 })
  assert.equal(await audio.evaluate(el => el.currentTime / el.duration), time)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
}
