import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture(
  'tests/ux/elevenlabs-canvas.fixture.tsx',
  'eleven-music-selection',
  async (page, { base, output }) => {
    page.setDefaultTimeout(6000)
    const screen = (width, height) => page.setViewportSize({ width, height })
    await screen(1100, 1000)
    await page.goto(base)
    await page.waitForFunction(() => !!window.elevenCanvas)
    const seconds = 37.72
    await page.evaluate((duration) => {
      window.elevenCanvas.advanced(2, duration, true)
      const state = window.elevenCanvas.canvas.getState()
      state.updateNode('target', { prompt: '轻柔钢琴，弦乐渐入，海边清晨的宁静感，纯音乐' })
      state.addNodeResult('target', {
        id: 'previous', type: 'audio', url: state.nodes.find(n => n.id === 'source').result.url, createdAt: 1,
        raw: { elevenLabsMode: 'reference_music', songId: 'sample-id' },
      })
      window.spendRequests = 0
      window.oxlycDesktop.tasks.grantSpend = async () => {
        window.spendRequests++
        throw new Error('Selecting a reference must not request a spending grant')
      }
    }, seconds)
    const card = page.locator('.eleven-music-composer')
    const track = card.locator('.em-selection')
    const start = card.locator('input[aria-label="选区开始（秒）"]')
    const end = card.locator('input[aria-label="选区结束（秒）"]')
    const length = card.locator('[data-selection-duration]')
    const player = card.locator('.audio-waveform-player audio')
    const preview = card.getByRole('button', { name: '试听选区', exact: true })
    const run = card.locator('[data-inline-generate]')
    const request = () => page.evaluate(() => window.elevenCanvas.request().extras)
    const range = async () => [Number(await start.inputValue()), Number(await end.inputValue())]
    const checkDuration = async () => {
      const [a, b] = await range()
      const displayed = Number((await length.innerText()).match(/\d+(?:\.\d+)?/)?.[0])
      assert.ok(Math.abs(displayed - (b - a)) <= 0.01, `duration ${displayed} for ${a}–${b}`)
    }
    const screenshot = async (scheme, width, height) => {
      await screen(width, height)
      await card.evaluate(async (el, colorScheme) => {
        document.documentElement.dataset.mantineColorScheme = colorScheme
        el.scrollTop = 0
        await document.fonts.ready
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      }, scheme)
      assert.equal(await card.evaluate(el => el.scrollWidth > el.clientWidth + 1), false, 'no horizontal overflow')
      const box = await card.boundingBox()
      assert.ok(box.x >= -1 && box.x + box.width <= width + 1, 'composer stays inside viewport')
      await card.screenshot({ path: path.join(output, `reference-${scheme}-${width}.png`), animations: 'disabled' })
    }
    await card.locator('[data-waveform-status="ready"]').waitFor()
    await card.getByText('海岸序曲.wav', { exact: true }).waitFor()
    assert.ok(Math.abs((await player.evaluate(el => el.duration)) - seconds) < 0.001)
    await start.fill('15')
    await end.fill('37')
    await end.blur()
    await checkDuration()
    const original = await request()
    assert.equal(original.archetype.modeId, 'reference_music')
    assert.equal(original.archetypeInput.reference_audio_urls.length, 1)
    assert.deepEqual([original.audio_start_seconds, original.audio_end_seconds], [15, 37])
    await screenshot('light', 1100, 1000)
    await screenshot('dark', 1100, 1000)
    await screenshot('dark', 390, 650)
    await screenshot('light', 320, 620)
    await screen(1100, 1000)
    await card.getByLabel('成曲时长（秒）').fill('45')
    await card.getByRole('button', { name: '强', exact: true }).click()
    const configured = await request()
    assert.equal(configured.music_length_ms, 45000)
    assert.equal(configured.condition_strength, 'high')
    assert.deepEqual(await range(), [15, 37])

    // Move by a fraction of the on-screen waveform, independent of the canvas scale.
    for (const [side, index, sign] of [['start', 0, 1], ['end', 1, -1]]) {
      const handle = track.locator(`[role="slider"][data-handle="${side}"]`)
      const before = await range()
      await handle.hover()
      const box = await handle.boundingBox()
      const width = (await track.boundingBox()).width
      await page.mouse.down()
      await page.mouse.move(box.x + box.width / 2 + sign * width / 10, box.y + box.height / 2, { steps: 12 })
      await page.mouse.up()
      const after = await range()
      assert.ok(Math.abs(after[index] - before[index] - sign * seconds / 10) < 0.5, `${side} tracks pointer`)
      assert.equal(after[1 - index], before[1 - index])
      await checkDuration()
      await handle.press(sign > 0 ? 'ArrowRight' : 'ArrowLeft')
      assert.ok(((await range())[index] - after[index]) * sign > 0, `${side} responds to arrow key`)
      await checkDuration()
    }
    const [a, b] = await range()
    const draft = await request()
    assert.deepEqual([draft.audio_start_seconds, draft.audio_end_seconds], [a, b])
    await preview.click()
    await page.waitForFunction(([el, from]) => !el.paused && el.currentTime >= from, [await player.elementHandle(), a])
    await card.getByRole('button', { name: '暂停选区', exact: true }).click()
    await preview.waitFor()
    assert.equal(await player.evaluate(el => el.paused), true)
    assert.ok((await player.evaluate(el => el.currentTime)) < b)

    const bar = track.locator('.em-selection-slide')
    const box = await bar.boundingBox()
    await bar.hover()
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2 - 36, box.y + box.height / 2, { steps: 6 })
    await page.mouse.up()
    const [movedA, movedB] = await range()
    assert.ok(movedA < a && Math.abs(movedB - movedA - (b - a)) < .001, 'slide without changing length')
    await start.fill('2')
    await end.fill('2.4')
    await preview.click()
    await page.waitForFunction(el => el.paused && el.currentTime >= 2.4 && el.currentTime < 2.6, await player.elementHandle())
    await preview.waitFor()

    await start.fill('0')
    await end.fill('37')
    await card.getByRole('alert').filter({ hasText: /30/ }).waitFor()
    assert.equal(await run.isDisabled(), true, 'reference over 30 seconds blocks generation')
    await start.fill('15')
    await end.blur()
    await card.locator('[data-inline-generate]:enabled').waitFor()
    await card.getByRole('button', { name: /局部重绘/ }).click()
    const edit = await request()
    assert.equal(edit.archetype.modeId, 'inpaint')
    assert.deepEqual(edit.archetypeInput.reference_audio_urls, original.archetypeInput.reference_audio_urls)
    await card.getByRole('button', { name: '参考创作', exact: true }).click()
    assert.deepEqual((await request()).archetypeInput.reference_audio_urls, original.archetypeInput.reference_audio_urls)
    assert.deepEqual(await range(), [15, 37])
    await page.evaluate(() => {
      const state = window.elevenCanvas.canvas.getState()
      const saved = JSON.parse(JSON.stringify({ nodes: state.nodes, edges: state.edges, groups: [] }))
      window.elevenCanvas.advanced(3)
      window.savedMusicDraft = saved
    })
    await card.waitFor({ state: 'hidden' })
    await page.evaluate(() => window.elevenCanvas.canvas.getState().restoreSnapshot(window.savedMusicDraft))
    await card.locator('[data-waveform-status=ready]').waitFor()
    assert.deepEqual(await range(), [15, 37], 'reopening the draft retains the exact range')
    assert.equal(await card.getByLabel('成曲时长（秒）').inputValue(), '45')
    assert.equal(await card.getByRole('button', { name: '强', exact: true }).getAttribute('aria-pressed'), 'true')
    assert.deepEqual(await page.evaluate(() => [window.spendRequests, window.elevenCanvas.audit.runs.length]), [0, 0])
    await page.goto(base + '/?en')
    await page.waitForFunction(() => !!window.elevenCanvas)
    await page.evaluate(duration => window.elevenCanvas.advanced(2, duration, true), seconds)
    await card.locator('[data-waveform-status=ready]').waitFor()
    await card.getByRole('button', { name: 'Preview selection' }).waitFor()
    await screenshot('dark', 375, 680)
    console.log('PASS: reference handles, numeric inputs, duration, keyboard, selection playback, billing guard, mode changes and responsive layouts')
  },
  { deviceScaleFactor: 1.5 },
)
