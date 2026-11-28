import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { unzipSync } from 'fflate'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'

export async function seedSceneVideo(page, temp) {
  const file = path.join(temp, 'test-shot.mp4')
  const ffmpeg = createRequire(import.meta.url)('@ffmpeg-installer/ffmpeg').path
  execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=12', '-t', '3',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', file], { windowsHide: true, timeout: 30000 })
  const sample = readFileSync(file)
  await page.evaluate(async encoded => {
    const projectId = 'drama-ui-test'
    const bridge = window.oxlycDesktop
    const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0)).buffer
    const imported = await bridge.assets.importFile({ projectId, fileName: '试片.mp4', bytes, kind: 'upload', contentType: 'video/mp4' })
    const record = await bridge.projects.read(projectId)
    const take = id => ({ id, type: 'video', url: imported.data.url, createdAt: 1, model: '样片' })
    const shot = (id, title, shotIndex) => ({ id, title, kind: 'video', categoryId: 'shots', shotIndex, status: 'success',
      position: { x: shotIndex * 180, y: 120 }, result: take(id + '-now'), history: [take(id + '-old')] })
    record.payload.generationCanvas.nodes = [shot('window', '车窗', 2), shot('ticket', '交票', 1)]
    await bridge.projects.save(projectId, record)
  }, sample.toString('base64'))
}

export async function verifySceneProduction({ app, page, native, sample, temp, pageErrors }) {
  const entry = page.getByRole('button', { name: '全剧资产库', exact: true })
  const created = native && app.waitForEvent('window')
  await entry.click()
  const surface = native ? await created : page
  if (native) surface.on('pageerror', e => pageErrors.push(e.message))
  const lib = surface.locator('dialog.drama-workspace')
  const button = name => lib.getByRole('button', { name, exact: true })
  await button('导入已有工作稿').click()
  await lib.locator('.drama-file input').setInputFiles({ name: '交票.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(sample)) })
  await button('铺入资产库').click()
  await button('开始按场制作').click()
  const scene = lib.getByLabel('制作场次', { exact: true })
  assert.equal(await scene.inputValue(), '1-1')
  const assets = lib.getByRole('region', { name: '本场素材', exact: true })
  await assets.getByText('车票', { exact: true }).waitFor()
  const shots = lib.getByRole('navigation', { name: '选择本场镜头' })
  assert.match(await shots.getByRole('button').first().innerText(), /交票/)
  await button('查看本场总表').click()
  await button('制作本场').click()
  assert.equal(await scene.inputValue(), '1-1')
  await scene.selectOption('1-2')
  assert.equal(await assets.getByText('车票', { exact: true }).count(), 0)
  assert.equal(await button('审看本场视频').isDisabled(), true)
  await button('新建本场画布').click()
  await lib.getByRole('heading', { name: '本场还没有镜头' }).waitFor()
  await scene.selectOption('1-1')
  await shots.waitFor()
  if (!native) {
    await button('关闭全剧资产库').click()
    await entry.click()
  }
  assert.equal(await scene.inputValue(), '1-1')
  await lib.screenshot({ path: path.join(temp, '按场制作.png') })
  if (!native) {
    await page.setViewportSize({ width: 480, height: 680 })
    await button('审看本场视频').scrollIntoViewIfNeeded()
    const fits = await lib.getByRole('region', { name: '按场制作', exact: true }).evaluate(el => el.scrollWidth <= el.clientWidth + 1)
    assert.ok(fits, 'scene controls remain accessible without horizontal scrolling')
    await page.setViewportSize({ width: 1280, height: 860 })
  }
  await button('审看本场视频').click()
  const review = page.getByRole('dialog', { name: /场次审片/ })
  await review.getByRole('button', { name: '从头顺播' }).click()
  const player = review.locator('video')
  await player.evaluate(video => video.play())
  await player.evaluate(video => { video.currentTime = video.duration - 0.15 })
  await review.locator('li[data-current="true"]').filter({ hasText: '车窗' }).waitFor()
  await review.getByLabel('交票 的视频版本').selectOption('ticket-old')
  await review.getByRole('button', { name: '上移 车窗' }).click()
  await review.getByRole('button', { name: '关闭审片' }).click()
  await entry.click()
  await button('导出本场视频素材').click()
  const output = page.getByRole('dialog', { name: /导出场次片段/ })
  assert.equal(await output.getByLabel('交票 的视频版本').inputValue(), 'ticket-old')
  const zip = path.join(temp, '交票.zip')
  await app.evaluate(({ dialog }, file) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: file }) }, zip)
  await output.getByRole('button', { name: '导出有结果的片段（ZIP）' }).click()
  const receipt = output.getByRole('status')
  await receipt.waitFor()
  assert.match(await receipt.innerText(), /已导出 2 段/)
  const files = unzipSync(readFileSync(zip))
  const list = JSON.parse(Buffer.from(files['scene.json']).toString('utf8'))
  assert.equal(list.scene, '1-1')
  assert.deepEqual(list.clips.map(clip => clip.resultId), ['window-now', 'ticket-old'])
  assert.ok(list.clips.every(clip => files[clip.file].byteLength > 1000))
  console.log('Verified scene handoff, asset scoping, canvas creation, ordered playback, retained takes and exported clips in', native ? 'native window.' : 'inline dialog.')
}
