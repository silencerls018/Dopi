import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/legacy-cleanup.fixture.tsx', 'legacy-cleanup', async (page, { base, output }) => {
  if (process.env.OXLYC_TEST_TAILWIND_CSS) {
    await page.route('**/style.css', route => route.fulfill({ contentType: 'text/css', body: fs.readFileSync(process.env.OXLYC_TEST_TAILWIND_CSS) }))
  }
  await page.setViewportSize({ width: 1300, height: 900 })
  await page.goto(base)
  const panel = page.locator('.generation-canvas-v2-assistant[data-collapsed=false]')
  await panel.waitFor()
  assert.equal(await page.locator('.canvas-orb-navigation').count(), 0)
  const navigation = page.locator('.canvas-category-strip')
  await navigation.getByRole('button', { name: '成果', exact: true }).click()
  await page.locator('[data-canvas-orb-board=generated] [data-orb-node][data-kind=audio]').waitFor()
  await navigation.getByRole('button', { name: '声音', exact: true }).click()
  const library = page.locator('[data-canvas-orb-board=audio]')
  await library.waitFor()
  const player = library.locator('.audio-waveform-player').first()
  await player.locator('.audio-waveform-toggle').click()
  await page.waitForFunction(() => document.querySelector('[data-canvas-orb-board=audio] audio')?.paused === false)
  await player.locator('.audio-waveform-toggle').click()
  assert.equal(await player.locator('audio').evaluate(audio => audio.paused), true)

  const heights = []
  for (const width of [900, 850, 650]) {
    await page.setViewportSize({ width, height: 900 })
    const dimensions = await panel.evaluate(element => ({ maxHeight: parseFloat(getComputedStyle(element).maxHeight), height: element.getBoundingClientRect().height }))
    assert.equal(dimensions.maxHeight, 812, '900px viewport minus 56px titlebar and 32px spacing; no removed timeline reservation')
    assert.ok(dimensions.height > 624, 'assistant recovers the old 188px timeline reservation')
    heights.push({ width, ...dimensions })
  }
  await page.screenshot({ path: path.join(output, 'narrow-assistant.png') })
  fs.writeFileSync(path.join(output, 'verification.json'), JSON.stringify({ resultsLibrary: true, audioLibraryPlayback: true, oldOrbAbsent: true, heights }, null, 2))
  console.log('PASS: current results/audio library, real audio playback, and 900/850/650px assistant height', heights)
})
