import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/node-reference-thumbnail.fixture.tsx', 'node-reference-thumbnail', async (page, { base }) => {
  const images = []
  page.on('pageerror', (error) => console.error(error.message))
  page.on('request', (request) => { if (request.resourceType() === 'image') images.push(request.url()) })
  await page.goto(base)
  await page.waitForFunction(() => document.querySelectorAll('img').length === 6 && [...document.images].every((image) => image.complete && image.naturalWidth > 0))
  const audit = await page.evaluate(() => window.referenceAudit)
  assert.equal(audit.filmstrips, 0, 'Small local video tiles must not extract 16-frame filmstrips')
  assert.equal(audit.generated.length, 6)
  assert.equal(audit.generated.filter((request) => request.kind === 'video').length, 3)
  assert(audit.generated.every((request) => request.projectId === 'source-project' && request.profile === 'thumbnail'))
  assert.equal(images.length, 6)
  assert(images.every((url) => url.startsWith(`${base}/thumbnail/`)), 'Original media must not be decoded for small tiles')
  await page.getByRole('button', { name: 'Toggle', exact: true }).click()
  await page.waitForFunction(() => document.querySelectorAll('img').length === 0)
  await page.goto(`${base}?fail`)
  await page.waitForFunction(() => document.querySelectorAll('[title*="oxlyc-local://"]').length === 3)
  assert.equal(await page.locator('img').count(), 0, 'Failed previews retain readable placeholders without original fallback')
  console.log('PASS: six local image/video reference tiles share thumbnail pipeline; zero original image requests and zero filmstrip extractions; readable image failure placeholders')
})
