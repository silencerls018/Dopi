// node tests/ux/canvas-pet-artwork.e2e.mjs
import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet-artwork.fixture.tsx', 'canvas-pet-artwork', async (page, { base }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto(base)
  const checked = await page.evaluate(() => window.checkArtwork())
  assert.equal(checked, 56)
  console.log('PASS all 56 stationary work drawings match the original cells at 3x, including both typing poses')
})
