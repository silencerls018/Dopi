import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('src/workbench/dramaAssets/blockingDiagram.ts', 'blocking-diagram', async (page, { base, output }) => {
  await page.goto(base)
  const results = await page.evaluate(async () => {
    const { drawBlockingDiagram, makeBlockingPng, floorPoint } = await import('/bundle.js')
    const actors = [
      { id: 'team-a', name: '甲队球员', x: 23, y: 42, facing: 80 },
      { id: 'team-b', name: '乙队球员', x: 52, y: 40, facing: 270 },
      { id: 'medic', name: '队医', x: 65, y: 69, facing: 322 },
    ]
    const anchors = [{ label: '冰场入口', x: 12, y: 18 }, { label: '替补席长椅', x: 77, y: 27 }, { label: '冰场围板', x: 39, y: 80 }]
    const frame = { prompt: '', description: '', actors, anchors }
    const colors = { 'team-a': '#2461ac', 'team-b': '#b44456', medic: '#35835f' }
    const board = document.createElement('canvas')
    drawBlockingDiagram(board, frame, colors)
    const png = makeBlockingPng(document, frame, colors)
    const exact = png === board.toDataURL('image/png')
    board.style.width = '450px'
    document.body.replaceChildren(board)
    const c = board.getContext('2d')
    const pixel = (x, y) => [...c.getImageData(Math.round(x), Math.round(y), 1, 1).data].slice(0, 3)
    const geometry = actors.map(a => {
      const { x, y } = floorPoint(a.x, a.y)
      const angle = a.facing * Math.PI / 180
      return { head: pixel(x, y - 20), torso: pixel(x, y - 5), edge: pixel(x + 8.5, y - 20),
        arrow: pixel(x + 40 * Math.sin(angle), y - 6 - 40 * Math.cos(angle) * Math.SQRT1_2) }
    })
    const bench = floorPoint(77, 27)
    const anchorInk = pixel(bench.x, bench.y - 8)
    drawBlockingDiagram(board, frame, colors, 'team-b')
    const selected = board.toDataURL('image/png') !== png
    const captions = []
    const fillText = c.fillText.bind(c)
    c.fillText = (line, x, y) => {
      const half = c.measureText(line).width / 2
      captions.push({ line, left: x - half, right: x + half, y })
      fillText(line, x, y)
    }
    const longName = 'DANIEL REED / NOAH VALE'
    drawBlockingDiagram(board, { ...frame, actors: [{ ...actors[0], name: longName, x: 100, y: 0, facing: 0 }], anchors: [] }, colors)
    c.fillText = fillText
    drawBlockingDiagram(board, frame, colors)
    return { exact, geometry, anchorInk, selected, captions, longName, png }
  })
  assert.equal(results.exact, true, 'the exported PNG uses the unselected board renderer')
  assert.equal(results.selected, true)
  const sourceColors = [[36, 97, 172], [180, 68, 86], [53, 131, 95]]
  for (const [index, actor] of results.geometry.entries()) {
    assert.deepEqual(actor.head, [255, 255, 255])
    assert.deepEqual(actor.torso, [255, 255, 255])
    assert.deepEqual(actor.edge, sourceColors[index])
    assert.deepEqual(actor.arrow, sourceColors[index])
  }
  assert.ok(Math.max(...results.anchorInk) - Math.min(...results.anchorInk) < 16)
  assert.equal(results.captions.map(entry => entry.line).join(' '), results.longName)
  assert.ok(results.captions.every(entry => entry.left >= 0 && entry.right <= 1000 && entry.y > 0 && entry.y < 720))
  writeFileSync(path.join(output, 'manual-blocking.png'), Buffer.from(results.png.split(',')[1], 'base64'))
  await page.locator('canvas').screenshot({ path: path.join(output, 'thumbnail.png') })
})
