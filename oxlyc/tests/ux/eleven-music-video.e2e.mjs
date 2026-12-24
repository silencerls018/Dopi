import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/elevenlabs-canvas.fixture.tsx', 'eleven-music-video', async (page, { base, output }) => {
  await page.setViewportSize({ width: 520, height: 840 })
  await page.goto(base)
  await page.waitForFunction(() => Boolean(window.elevenCanvas))
  await page.evaluate(() => window.elevenCanvas.music())
  await page.getByRole('button', { name: '视频配乐', exact: true }).click()
  const generate = page.locator('[data-inline-generate]')
  assert.equal(await generate.isDisabled(), true)

  // Two wired clips and one attachment with distinct local thumbnail cache entries.
  const { urls, covers } = await page.evaluate(() => {
    const canvas = window.elevenCanvas.canvas.getState
    const colors = ['#5673AB', '#E3AC68', '#6CB096']
    const urls = colors.map((_, i) => `oxlyc-local://asset/p/clip${i}.mp4`)
    const covers = colors.map(color => {
      const frame = document.createElement('canvas')
      frame.width = 80
      frame.height = 54
      const context = frame.getContext('2d')
      context.fillStyle = color
      context.fillRect(0, 0, frame.width, frame.height)
      return frame.toDataURL()
    })
    window.oxlycDesktop.previewCache = { lookup: async jobs => jobs.map(job => ({ url: covers[urls.indexOf(job.url)] })) }
    const target = canvas().nodes.find(n => n.id === 'target')
    const clips = urls.slice(0, 2).map((url, i) => ({
      id: 'source' + i, title: '视频' + i, kind: 'asset', position: { x: 0, y: i * 200 },
      result: { type: 'video', id: 'r' + i, url, createdAt: 1 },
    }))
    canvas().restoreSnapshot({ nodes: [target, ...clips], groups: [], edges: [] })
    for (const clip of clips) {
      canvas().startConnection(clip.id)
      if (!canvas().connectToNode(target.id).ok) throw new Error('video connection failed')
    }
    canvas().updateNode(target.id, { meta: { ...target.meta, referenceVideoUrls: [urls[2]] } })
    return { urls, covers }
  })

  const tiles = page.locator('[data-asset-reference-tile]')
  await tiles.nth(2).waitFor()
  const request = () => page.evaluate(() => window.elevenCanvas.request())
  assert.deepEqual((await request()).extras.archetypeInput.reference_video_urls, urls)
  await tiles.nth(2).dragTo(tiles.first())
  const reordered = [urls[2], urls[0], urls[1]]
  assert.deepEqual((await request()).extras.archetypeInput.reference_video_urls, reordered)
  await page.waitForFunction(() => document.querySelectorAll('[data-asset-reference-tile] img').length === 3)
  assert.deepEqual(await tiles.locator('img').evaluateAll(imgs => imgs.map(img => img.src)), [covers[2], covers[0], covers[1]])
  assert.equal(await tiles.evaluateAll(items => items.every((tile, index) => {
    const bounds = tile.getBoundingClientRect()
    const badge = tile.querySelector(':scope > span:last-of-type')
    const remove = tile.querySelector(':scope > button')?.getBoundingClientRect()
    return badge?.textContent === String(index + 1) && badge.getBoundingClientRect().left >= bounds.left &&
      remove && remove.top >= bounds.top && remove.right <= bounds.right
  })), true)
  await page.getByLabel('风格标签').fill('轻快，木吉他')
  await page.getByLabel('生成音效').check()
  await page.getByLabel('音乐与音效分轨').check()
  assert.equal(await generate.isEnabled(), true)
  assert.equal(await page.locator('.em-panel').evaluateAll(els => els.some(el => el.scrollWidth > el.clientWidth + 1)), false)
  await page.screenshot({ path: path.join(output, 'video-music.png') })
  await generate.click()
  await page.waitForFunction(() => window.elevenCanvas.audit.runs.length === 1)
  const sent = await page.evaluate(() => window.elevenCanvas.audit.runs[0].request)
  assert.equal(sent.prompt, '')
  assert.equal(sent.extras.video_tags, '轻快，木吉他')
  assert.equal(sent.extras.add_sfx, true)
  assert.equal(sent.extras.separate_tracks, true)
  assert.deepEqual(sent.extras.archetypeInput.reference_video_urls, reordered)
  console.log('PASS: optional video prompt, mixed clip reordering, tags, SFX, separate tracks and narrow layout')
})
