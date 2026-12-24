/* global window, document */
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/elevenlabs-canvas.fixture.tsx', 'audio-strip-reports', async (page, { base, output }) => {
  page.setDefaultTimeout(5000)
  const node = page.locator('[data-node-id="target"]')
  const card = node.locator('.generation-node-error')
  const body = card.locator('.generation-node-error__body')
  const actions = card.locator('.generation-node-error__actions')
  const source = "Error invoking remote method 'oxlyc:tasks:run': Error: ElevenLabs HTTP 401：请求未获授权，请检查当前密钥是否有效及该操作所需权限。"
  for (const [width, zoom, scenario] of [[1100, 1, 'light'], [380, 0.65, 'en'], [1640, 3, 'dark']]) {
    await page.setViewportSize({ width, height: 840 })
    await page.goto(base + '/?strip&zoom=' + zoom + '&' + scenario)
    await node.waitFor()
    const previous = scenario === 'en'
    await page.evaluate(({ previous, zoom }) => {
      const state = window.elevenCanvas.canvas.getState()
      const old = state.nodes.find(n => n.id === 'source').result
      const target = state.nodes.find(n => n.id === 'target')
      const meta = { ...target.meta, modelKey: 'eleven_v4_turbo', elevenLabsVoiceMode: 'existing',
        elevenLabs: { ...target.meta.elevenLabs, id: 'eleven_v4_turbo', name: 'Eleven v4 Turbo' } }
      state.setCanvasZoom(zoom)
      state.restoreSnapshot({ nodes: [{ ...target, position: { x: 12, y: 48 }, meta,
        ...(previous && { status: 'success', result: old }) }], edges: [], groups: [], selectedNodeIds: [target.id] })
    }, { previous, zoom })
    await node.locator(previous ? '.audio-waveform-player' : 'input[type=file][accept="audio/*"]').first().waitFor({ state: 'attached' })
    const before = await node.boundingBox()
    assert.equal(Math.round(before.height / zoom), 72)
    const message = source + (previous ? '\n' + 'long-detail-without-spaces-'.repeat(100) : '')
    await page.evaluate(error => window.elevenCanvas.canvas.getState().updateNode('target', { status: 'error', error }), message)
    await body.waitFor()
    assert.equal(await actions.getByRole('link').getAttribute('href'), 'https://elevenlabs.io/app/developers/request-log')
    assert.match(await body.innerText(), /Text to Speech/)
    assert.doesNotMatch(await body.innerText(), /API Key 无效|Invalid API key/i)
    await card.screenshot({ path: path.join(output, 'error-' + scenario + '.png') })
    assert.deepEqual(await node.boundingBox(), before)
    const geometry = await body.evaluate(el => {
      const bounds = el.getBoundingClientRect()
      const title = el.querySelector('div span').getBoundingClientRect()
      const hint = el.querySelector('p')?.getBoundingClientRect()
      const bar = el.nextElementSibling.getBoundingClientRect()
      const hit = document.elementFromPoint(title.left + 2, (title.top + title.bottom) / 2)
      return { visible: el.contains(hit) && title.top >= bounds.top - 1 && title.bottom <= bounds.bottom + 1,
        hintVisible: !!hint && hint.top + hint.height <= bounds.bottom + 1,
        separate: bounds.right <= bar.left, horizontalOverflow: el.scrollWidth > el.clientWidth + 1 }
    })
    assert.ok(geometry.visible && geometry.separate && !geometry.horizontalOverflow, JSON.stringify(geometry))
    if (scenario !== 'en') assert.ok(geometry.hintVisible, JSON.stringify(geometry))
    for (const action of await actions.locator('button, a').all()) await action.click({ trial: true })
    await node.locator('[data-node-composer-pin]').click({ trial: true })
    await actions.locator('[aria-haspopup="dialog"]').click()
    const dialog = page.getByRole('dialog')
    await dialog.waitFor()
    assert.equal(await dialog.locator('pre').textContent(), message)
    assert.equal(await dialog.evaluate(el => el.scrollWidth > el.clientWidth + 1), false)
    if (previous) {
      await dialog.screenshot({ path: path.join(output, 'details-narrow.png') })
      assert.ok(await dialog.locator('pre').evaluate(el => {
        el.scrollTop = el.scrollHeight
        return el.scrollTop > 0 && el.scrollWidth <= el.clientWidth + 1
      }))
    }
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    await page.evaluate(() => window.elevenCanvas.canvas.getState().updateNode('target', {
      error: 'ElevenLabs HTTP 401（unauthorized）：当前密钥缺少 Text to Speech 权限（text_to_speech）。',
    }))
    await actions.locator('a[href$="/developers/api-keys"]').waitFor()
    assert.match(await body.innerText(), /Text to Speech/)
    for (const [message, zh, en] of [
      ["Error invoking remote method 'oxlyc:tasks:run': Error: ElevenLabs HTTP 400：服务端处理失败，请到官网核对任务状态。", 'ElevenLabs 拒绝了请求', 'ElevenLabs rejected the request'],
      ['ElevenLabs HTTP 400：[music_upload] 上传失败。 Request ID: 40140242940140242940140242940140', 'ElevenLabs 拒绝了音乐上传', 'Music upload rejected'],
      ['ElevenLabs HTTP 422（invalid_parameters）：[music_generate] 参数无效。 官方原因：Check the plan', '音乐生成请求被拒绝', 'Music generation rejected'],
      ['ElevenLabs HTTP 400（music_copyright_violation）：[music_upload] 版权检查未通过。', '音乐未通过版权检查', 'Music failed the copyright check'],
    ]) {
      await page.evaluate(error => {
        const state = window.elevenCanvas.canvas.getState()
        const target = state.nodes.find(n => n.id === 'target')
        state.updateNode('target', { status: 'error', error, meta: {
          ...target.meta, modelKey: 'music_v2_5', archetype: { modeId: 'reference_music' },
          elevenLabs: { id: 'music_v2_5', name: 'Music v2.5', capability: 'music' },
        } })
      }, message)
      await body.getByText(previous ? en : zh, { exact: true }).waitFor()
      assert.equal(await actions.getByRole('link').getAttribute('href'), 'https://elevenlabs.io/app/developers/request-log')
      assert.equal(await actions.getByRole('button', { name: /重试|retry/i }).count(), 0)
      assert.equal(await body.evaluate(el => el.querySelector('p').getBoundingClientRect().bottom <= el.getBoundingClientRect().bottom + 1), true, message)
      if (en === 'Music upload rejected') await card.screenshot({ path: path.join(output, 'upload-' + scenario + '.png') })
      for (const action of await actions.locator('button, a').all()) await action.click({ trial: true })
      assert.deepEqual(await node.boundingBox(), before)
    }
    await page.evaluate(() => window.elevenCanvas.canvas.getState().updateNode('target', { status: 'recoverable' }))
    const recover = node.locator('.generation-node-recoverable')
    await recover.waitFor()
    assert.ok(await recover.locator('p').evaluate(el => el.clientHeight >= 16))
    for (const action of await recover.locator('button').all()) await action.click({ trial: true })
    if (previous) {
      await page.evaluate(() => {
        const state = window.elevenCanvas.canvas.getState()
        state.updateNode('target', { status: 'success', result: { ...state.nodes[0].result, downloadStatus: 'failed' } })
      })
      const download = node.locator('.generation-node-download-error')
      await download.waitFor()
      assert.ok(await download.evaluate(el => el.clientHeight >= el.scrollHeight && el.clientWidth >= el.scrollWidth))
      await download.locator('button').click({ trial: true })
    }
    assert.deepEqual(await node.boundingBox(), before)
    assert.deepEqual(await page.evaluate(() => [window.elevenCanvas.audit.clones.length, window.elevenCanvas.audit.runs.length]), [0, 0])
  }
  console.log('PASS: audio errors, ElevenLabs upload and generation rejections without blind retries, technical details, prior waveform, pending recovery, download failure, stable geometry at 65%, 100%, 300%')
})
