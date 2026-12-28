// node tests/ux/canvas-node-chat-wire.e2e.mjs
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import ffmpeg from '@ffmpeg-installer/ffmpeg'
import { require as loadTs } from 'tsx/cjs/api'
import { withProductionFixture } from './productionFixture.mjs'

const { readCanvas } = loadTs('../../electron/capabilityCore/canvasGraph.ts', import.meta.url)
const { canvasReadView } = loadTs('../../electron/capabilityCore/canvasReadView.ts', import.meta.url)

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-node-chat-wire', async (page, { base, output }) => {
  page.setDefaultTimeout(8000)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc.canvas-pet.v1', 'false')
    localStorage.setItem('oxlyc:canvas:composer-pinned', 'false')
  })
  const image = index => path.resolve('resources/onboarding-demo', 'shot-' + index + '.jpg')
  const clip = path.join(output, 'shot.mp4')
  execFileSync(ffmpeg.path, ['-v', 'error', '-loop', '1', '-i', image(3), '-vf', 'scale=640:-2', '-r', '10',
    '-t', '4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-threads', '1', '-movflags', '+faststart', '-y', clip], { windowsHide: true })
  await page.route('**/video/shot.mp4', route => route.fulfill({ path: clip, contentType: 'video/mp4' }))
  await page.route(/\/(?:image|thumbnail)\/\d\.png$/, route => route.fulfill({
    path: image(route.request().url().endsWith('/0.png') ? 2 : 3), contentType: 'image/jpeg',
  }))
  const capture = name => page.screenshot({ path: path.join(output, name + '.png'), animations: 'disabled' })
  const node = id => page.locator('.generation-canvas-v2-node[data-node-id="' + id + '"]')
  const snapshot = () => page.evaluate(() => window.petTest.snapshot())
  const prompt = '保留人物、机器人和环境的原有关系，镜头缓慢推进，时长 4 秒。'
  try {
    await page.goto(base + '?handoff')
    await page.locator('[data-viewport-ready=true]').waitFor()
    await page.evaluate(prompt => {
      const initial = structuredClone(window.petTest.snapshot())
      initial.nodes.find(n => n.id === 'shot-0').prompt = '黄昏的街角，男孩与小机器人一起走上回家的路。'
      const target = initial.nodes.find(n => n.id === 'shot-1')
      Object.assign(target, { kind: 'video', title: '镜头二 · 结伴回家', prompt, size: { width: 352, height: 352 },
        position: { x: 585, y: 160 }, meta: { videoAspectRatio: 1, previewHeight: 352, userResized: true },
        result: { id: 'clip-2', type: 'video', url: '/video/shot.mp4', thumbnailUrl: '/image/1.png', width: 640, height: 640,
          durationSeconds: 4, createdAt: 1 } })
      window.petTest.restoreArt(initial)
    }, prompt)
    await node('shot-0').click()
    await page.waitForFunction(() => window.petTest.snapshot().selectedNodeIds.includes('shot-0'))
    const before = await snapshot()
    const handle = node('shot-1').locator('.generation-canvas-v2-node__magnetic-handle[data-side="right"], .generation-canvas-v2-node__handle--output')
    await handle.hover()
    const box = await handle.boundingBox()
    await page.mouse.down()
    await page.mouse.move(box.x + box.width + 40, box.y, { steps: 4 })
    await page.locator('.generation-canvas-v2__stage[data-connecting=true]').waitFor()
    await page.mouse.move(1150, 340, { steps: 10 })
    await page.mouse.up()
    const handoff = page.getByRole('menuitem', { name: '交给画布助手', exact: true })
    await handoff.waitFor()
    await handoff.hover()
    await capture('menu')
    await handoff.click()
    const subject = page.locator('.pet-dialog__subject')
    await subject.getByText('镜头二 · 结伴回家', { exact: true }).waitFor()
    await subject.locator('[data-pet-node-preview="shot-1"]').waitFor()
    const optimize = page.getByRole('button', { name: '优化提示词', exact: true })
    await optimize.waitFor()
    assert.equal(await page.locator('.canvas-assistant__composer [data-attachment-status]').count(), 0)
    assert.equal(await page.evaluate(() => window.petTest.requests.length), 0)
    assert.deepEqual((await snapshot()).selectedNodeIds, before.selectedNodeIds)
    await capture('sidebar')
    await optimize.click()
    await page.waitForFunction(() => window.petTest.requests.length === 1)
    const request = await page.evaluate(() => window.petTest.requests[0])
    assert.ok(!request.attachments?.length)
    const context = JSON.parse(request.canvasTurnContext.split('\n').find(line => line.startsWith('{') && line.includes('"canvasFocus"')))
    assert.deepEqual(context.selectedNodeIds, ['shot-1'])
    assert.equal(context.canvasFocus.source, 'wire')
    const [video] = context.canvasFocus.nodes
    assert.equal(video.hasPrompt, true)
    assert.equal(video.resultId, 'clip-2')
    assert.equal(video.resultType, 'video')
    assert.ok(context.canvasFocus.links.some(link => link.from === 'shot-0' && link.to === 'shot-1'))
    const detail = canvasReadView(readCanvas(await snapshot(), video.nodeId), { nodeId: video.nodeId }, { nativeOverview: true })
    assert.equal(detail.prompt, prompt)
    assert.equal(detail.hasResult, true)
    await subject.waitFor()
    await page.evaluate(() => window.petTest.finish('建议保留四秒推进镜头。'))
    await page.getByText('建议保留四秒推进镜头。', { exact: true }).waitFor()
    await subject.waitFor({ state: 'detached' })
    const after = await snapshot()
    assert.deepEqual(after.selectedNodeIds, before.selectedNodeIds)
    assert.deepEqual(after.edges, before.edges)
    assert.deepEqual(after.nodes.map(n => [n.id, n.prompt, n.result]), before.nodes.map(n => [n.id, n.prompt, n.result]))
    assert.deepEqual(await page.evaluate(() => [window.petTest.requests.length, window.petTest.generated, window.petTest.cancelled]), [1, 0, 0])
    console.log('PASS real video output port → menu → assistant uses node, prompt and links; selection unchanged, no MP4 attachment, released on completion.')
  } catch (error) {
    await capture('failed')
    throw error
  }
})
