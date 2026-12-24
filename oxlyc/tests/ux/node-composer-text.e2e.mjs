/* global window, document, NodeFilter, getComputedStyle */
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/inline-node-composer.fixture.tsx', 'node-composer-text', async (page, { base, output }) => {
  await page.setViewportSize({ width: 1600, height: 1200 })
  await page.addInitScript(() => localStorage.setItem('oxlyc.prompt-text-color-rules.v1', JSON.stringify([
    { id: 'test-rain', kind: 'keyword', text: '细雨', scope: 'generation', color: '#245B78', enabled: true },
  ])))
  await page.goto(base)
  await page.evaluate(() => {
    window.inlineTest.portrait()
    window.inlineTest.canvas.getState().updateNode('node-0', { status: 'running', prompt: '雨落在屋檐。', size: { width: 600, height: 180 } })
  })
  const node = page.locator('[data-node-id="node-0"]')
  const editor = node.locator('.ProseMirror')
  await editor.waitFor()
  const drag = async (from, to) => {
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(to.x, to.y, { steps: 12 })
    await page.mouse.up()
  }
  const points = await editor.evaluate(el => {
    const range = document.createRange()
    range.selectNodeContents(el.querySelector('p'))
    const line = range.getBoundingClientRect()
    const viewport = el.closest('.node-inline-composer__prompt').getBoundingClientRect()
    return { start: { x: line.left + 1, y: line.top + line.height / 2 }, end: { x: line.right - 1, y: line.top + line.height / 2 },
      padding: { x: viewport.left + 6, y: viewport.bottom - 4 } }
  })
  await drag(points.padding, points.start)
  assert.equal(await page.evaluate(() => window.getSelection().isCollapsed), true, 'Dragging from prompt padding must not start a text range')
  const position = () => page.evaluate(() => window.inlineTest.canvas.getState().nodes[0].position)
  const before = await position()
  const media = await node.locator('.generation-canvas-v2-node__preview').boundingBox()
  await drag(points.start, points.end)
  assert.equal(await page.evaluate(() => window.getSelection().toString()), '雨落在屋檐。')
  await drag({ x: media.x + media.width / 2, y: media.y + media.height / 2 }, points.start)
  assert.notDeepEqual(await position(), before, 'The running video node must still move')
  assert.equal(await page.evaluate(() => window.getSelection().isCollapsed), true)
  await page.evaluate(position => window.inlineTest.canvas.getState().updateNode('node-0', { position }), before)
  await page.keyboard.down('Shift')
  await drag({ x: media.x - 50, y: media.y - 20 }, { x: 1490, y: points.padding.y + 40 })
  await page.keyboard.up('Shift')
  assert.equal(await page.evaluate(() => window.inlineTest.canvas.getState().selectedNodeIds.length), 2)
  assert.equal(await page.evaluate(() => window.getSelection().isCollapsed), true, 'A marquee must select nodes without selecting their text')
  await page.evaluate(() => window.inlineTest.canvas.getState().selectNode('node-0'))
  await editor.waitFor()
  await drag(points.start, points.end)
  assert.equal(await page.evaluate(() => window.getSelection().toString()), '雨落在屋檐。', 'Prompt text must remain selectable')
  await page.evaluate(() => {
    window.inlineTest.portrait()
    window.inlineTest.canvas.getState().updateNode('node-0', {
      status: 'idle', size: { width: 600, height: 180 }, position: { x: 100, y: 140 },
      prompt: Array.from({ length: 12 }, (_, i) => `第${i + 1}行：细雨落在屋檐。`).join('\n'),
    })
  })
  await editor.waitFor()
  // Measure actual rendered glyphs, not just computed font-size (which ignores transforms).
  const textMetrics = async selector => node.locator(selector).evaluate(element => {
    const range = document.createRange()
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    const first = walker.nextNode()
    range.setStart(first, 0); range.setEnd(first, 1)
    const glyph = range.getBoundingClientRect()
    const model = element.closest('[data-inline-composer]').querySelector('.node-inline-composer__model')
    const modelText = document.createTreeWalker(model, NodeFilter.SHOW_TEXT).nextNode()
    range.setStart(modelText, 0); range.setEnd(modelText, 1)
    const modelGlyph = range.getBoundingClientRect()
    const viewport = element.closest('.node-inline-composer__prompt, .node-inline-composer__prompt-preview').getBoundingClientRect()
    const paragraphs = [...element.querySelectorAll('p')].map(p => p.getBoundingClientRect())
    return { glyphHeight: glyph.height, modelGlyphHeight: modelGlyph.height, modelFont: getComputedStyle(model).fontSize, visibleLines: paragraphs.filter(p => p.top >= viewport.top - 1 && p.bottom <= viewport.bottom + 1).length,
      lineHeight: paragraphs[0].height, font: getComputedStyle(element).fontSize }
  })
  const baseline = await textMetrics('.ProseMirror')
  assert.equal(baseline.visibleLines, 8, JSON.stringify(baseline))
  assert.equal(baseline.font, '13px')
  assert.equal(baseline.modelFont, baseline.font)
  let floatingBaseline
  for (const zoom of [0.5, 1, 1.8]) {
    await page.evaluate(zoom => window.inlineTest.zoom(zoom), zoom)
    await page.waitForTimeout(100)
    const active = await textMetrics('.ProseMirror')
    assert.ok(Math.abs(active.glyphHeight - baseline.glyphHeight * zoom) < 0.75, JSON.stringify({ zoom, baseline, active }))
    assert.ok(Math.abs(active.modelGlyphHeight - baseline.modelGlyphHeight * zoom) < 0.75, JSON.stringify({ zoom, baseline, active }))
    assert.equal(active.modelFont, active.font)
    assert.equal(active.visibleLines, 8)
    if (zoom === 1.8) {
      const box = await node.locator('[data-inline-composer]').boundingBox()
      await page.evaluate(({ zoom, y }) => window.inlineTest.zoom(zoom, { x: 0, y }), { zoom, y: 150 - box.y })
      await node.locator('[data-inline-composer]').screenshot({ path: path.join(output, 'pinned-180-percent.png') })
      await page.evaluate(zoom => window.inlineTest.zoom(zoom), zoom)
    }
    await page.evaluate(() => window.inlineTest.canvas.getState().selectNode(''))
    assert.equal(await page.locator('.ProseMirror').count(), 0)
    const idle = await textMetrics('.prompt-document-preview')
    assert.ok(Math.abs(idle.glyphHeight - active.glyphHeight) < 0.75 && Math.abs(idle.lineHeight - active.lineHeight) < 0.2, JSON.stringify({ zoom, active, idle }))
    assert.equal(idle.modelFont, idle.font)
    assert.equal(idle.visibleLines, 8)
    await page.evaluate(() => window.inlineTest.canvas.getState().selectNode('node-0'))
    await editor.waitFor()
    await node.locator('[data-node-composer-pin]').click()
    const floating = await textMetrics('.ProseMirror')
    floatingBaseline ??= floating
    assert.ok(Math.abs(floating.glyphHeight - baseline.glyphHeight) < 0.75, JSON.stringify({ zoom, floating }))
    assert.ok(Math.abs(floating.modelGlyphHeight - floatingBaseline.modelGlyphHeight) < 0.75, JSON.stringify({ zoom, floating }))
    // Unpinned typography remains exactly as before this pinned-only change.
    assert.equal(floating.font, '13px')
    assert.equal(floating.modelFont, '12px')
    assert.equal(floating.visibleLines, 8)
    await node.locator('[data-node-composer-pin]').click()
  }
  const referenceUrls = []
  for (const [width, height] of [[1024, 384], [512, 1024], [1024, 1024]]) {
    const url = `/image/ref-${width}x${height}.svg`
    referenceUrls.push(url)
    await page.route('**' + url, route => route.fulfill({
      contentType: 'image/svg+xml',
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="teal"/></svg>`,
    }))
  }
  await page.evaluate(referenceImageUrls => {
    window.inlineTest.zoom(1)
    const store = window.inlineTest.canvas.getState(), node = store.nodes.find(n => n.id === 'node-0')
    const mentions = referenceImageUrls.map(url => `@[asset:${encodeURIComponent(url)}]`).join(' ')
    store.updateNode(node.id, { prompt: `镜头01｜0–3秒\n细雨落在屋檐。\n\n- 表演：\n角色看向 ${mentions}\n`,
      meta: { ...node.meta, referenceImageUrls, referenceVideoUrls: [], referenceAudioUrls: [] } })
  }, referenceUrls)
  const formatting = async selector => node.locator(selector).evaluate(element => ({
    paragraphs: [...element.querySelectorAll('p')].map(p => {
      const s = getComputedStyle(p)
      return { text: p.textContent, height: p.getBoundingClientRect().height, padding: s.paddingLeft, margin: s.margin, font: s.font }
    }),
    headings: [...element.querySelectorAll('.video-prompt-heading__label')].map(el => ({ text: el.textContent, color: getComputedStyle(el).color })),
    colored: [...element.querySelectorAll('[data-prompt-color-rule]')].map(el => ({ text: el.textContent, color: getComputedStyle(el).color })),
    mentions: [...element.querySelectorAll('[data-asset-mention]')].map(el => ({ text: el.textContent, height: el.getBoundingClientRect().height, width: el.getBoundingClientRect().width })),
  }))
  const checkMentionPreviews = async prompt => {
    const mentions = prompt.locator('[data-asset-mention]')
    const thumbSize = (await mentions.first().locator('img').boundingBox()).width
    for (const [index, url] of referenceUrls.entries()) {
      const mention = mentions.nth(index)
      const thumb = await mention.locator('img').boundingBox()
      assert.deepEqual([thumb.width, thumb.height], [thumbSize, thumbSize], 'All inline thumbnails stay the same square size')
      // Scrolling the prompt dismisses a hover preview. Finish scrolling before entering the chip.
      await page.mouse.move(5, 5)
      await mention.scrollIntoViewIfNeeded()
      await mention.hover()
      const fits = await page.locator(`[data-asset-hover-preview="image"] img[src="${url}"]`).evaluate(async image => {
        await image.decode()
        const frame = image.closest('[data-asset-hover-preview]').getBoundingClientRect()
        const box = image.getBoundingClientRect()
        return box.width > 0 && box.height > 0 && getComputedStyle(image).objectFit === 'contain'
          && box.left >= frame.left && box.right <= frame.right && box.top >= frame.top && box.bottom <= frame.bottom
      })
      assert.ok(fits, `The whole reference must fit inside the hover preview for ${url}`)
    }
  }
  await editor.locator('[data-asset-mention]').first().waitFor()
  const activeFormat = await formatting('.ProseMirror')
  assert.ok(activeFormat.headings.length >= 1)
  assert.equal(activeFormat.colored[0].color, 'rgb(36, 91, 120)')
  assert.equal(activeFormat.mentions[0].text, '图片1')
  await checkMentionPreviews(editor)
  await page.evaluate(() => window.inlineTest.canvas.getState().selectNode(''))
  const idleFormat = await formatting('.prompt-document-preview')
  assert.deepEqual(idleFormat, activeFormat)
  await node.locator('.node-inline-composer__card').screenshot({ path: path.join(output, 'shared-inactive.png') })
  await checkMentionPreviews(node.locator('.prompt-document-preview'))
  assert.equal(await page.locator('body > [data-asset-hover-preview]').evaluate(el => getComputedStyle(el).zIndex), '10000')
  assert.equal(await page.locator('.ProseMirror').count(), 0)
  console.log('PASS: eight visible lines at 50/100/180%, pinned prompt/model scale together, ordinary floating size, shared formatting, uniform thumbnails and uncropped wide, tall and square hover previews in both prompt modes')
})
