/* global nativeCanvasAudit, nativeCanvasFixture, runtimeFixture */
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-native-assistant.fixture.tsx', 'canvas-hermes-runtime', async (page, { base, output }) => {
  page.setDefaultTimeout(8000)
  const draft = '请整理这段分镜，保留原对白。'
  const input = page.getByRole('textbox', { name: '画布助手输入' })
  const send = page.getByRole('button', { name: '发送', exact: true })
  const runtime = page.locator('[data-hermes-runtime]')
  const source = runtime.getByRole('combobox', { name: '下载来源' })
  const progress = runtime.getByRole('progressbar')
  const screenshot = async name => {
    const composer = page.locator('.canvas-assistant__composer')
    assert.ok(await composer.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    await composer.screenshot({ path: path.join(output, name + '.png') })
  }
  const open = async mode => {
    await page.goto(base + '/?theme=dark&runtime=' + mode)
    await page.getByText('Hermes 保存的原对话', { exact: true }).waitFor()
    await page.getByRole('combobox', { name: 'Hermes 对话模型' }).locator('option:checked').filter({ hasText: 'Hermes 测试模型 A' }).waitFor({ state: 'attached' })
    await input.fill(draft)
  }
  const checkHeld = async downloads => {
    assert.ok(await send.isDisabled())
    await input.press('Enter')
    assert.equal(await input.inputValue(), draft)
    assert.deepEqual(await page.evaluate(() => ({
      downloads: runtimeFixture.downloads,
      turns: nativeCanvasAudit.reservations.length,
      requests: nativeCanvasAudit.hermesRequests.length,
    })), { downloads, turns: 0, requests: 0 })
    assert.doesNotMatch(await page.locator('.canvas-assistant').innerText(), /RUNTIME_DOWNLOAD_REQUIRED|RUNTIME_STATUS_UNAVAILABLE|DOWNLOAD_FAILED/)
  }
  const sendOnce = async () => {
    await runtime.waitFor({ state: 'hidden' })
    await page.locator('.canvas-assistant__send:enabled').waitFor()
    assert.equal(await input.inputValue(), draft)
    assert.equal(await page.evaluate(() => nativeCanvasAudit.hermesRequests.length), 0)
    await send.click()
    await page.waitForFunction(() => nativeCanvasAudit.hermesRequests.length > 0)
    await page.evaluate(() => nativeCanvasFixture.finishHermes('整理完成'))
    await page.getByText('整理完成', { exact: true }).waitFor()
    const requests = await page.evaluate(() => nativeCanvasAudit.hermesRequests)
    assert.equal(requests.length, 1)
    assert.ok(requests[0].prompt.includes(draft))
    assert.equal(requests[0].canvasTextApi.modelKey, 'hermes-a')
  }

  await open('missing')
  const download = runtime.getByRole('button', { name: '下载 Hermes', exact: true })
  await download.waitFor()
  await checkHeld([])
  assert.equal(await source.inputValue(), 'github')
  assert.match(await source.locator('option:checked').innerText(), /GitHub.*旧版 0\.23\.1/)
  await screenshot('missing')
  await download.click()
  await progress.waitFor()
  assert.equal(await progress.evaluate(bar => bar.value / bar.max), 0.4)
  await checkHeld(['github'])
  await screenshot('downloading')
  await page.evaluate(() => runtimeFixture.finish(false))
  const retry = runtime.getByRole('button', { name: '重试', exact: true })
  await retry.waitFor()
  await checkHeld(['github'])
  await screenshot('failed')
  await source.selectOption('cnb')
  await retry.click()
  await progress.waitFor()
  await checkHeld(['github', 'cnb'])
  await page.evaluate(() => runtimeFixture.finish(true))
  await sendOnce()
  assert.deepEqual(await page.evaluate(() => runtimeFixture.downloads), ['github', 'cnb'])
  console.log('PASS: an available model cannot bypass a missing runtime. Switching download sources preserves the draft until manual send.')

  await open('read-error')
  await retry.waitFor()
  await checkHeld([])
  await retry.click()
  await download.waitFor()
  await checkHeld([])
  await page.evaluate(() => runtimeFixture.publish('ready'))
  await sendOnce()
  assert.deepEqual(await page.evaluate(() => runtimeFixture.downloads), [])
  console.log('PASS: retrying a failed check only refreshes status. Setup completed in another window unblocks the original draft.')

  await open('late')
  await page.waitForFunction(() => runtimeFixture.pendingStatus())
  await checkHeld([])
  await page.evaluate(() => runtimeFixture.publish('ready'))
  await page.locator('.canvas-assistant__send:enabled').waitFor()
  await page.evaluate(() => runtimeFixture.release())
  await sendOnce()
  console.log('PASS: an older missing status cannot undo a newer ready event.')

  for (const mode of ['ready', 'disabled']) {
    await open(mode)
    await sendOnce()
    assert.deepEqual(await page.evaluate(() => runtimeFixture.downloads), [])
  }
  console.log('PASS: installed Hermes and non-portable environments work without a download.')

  // The previous turn's completion callback still holds the send function from before the runtime disappeared.
  await open('ready')
  await send.click()
  await page.waitForFunction(() => nativeCanvasAudit.hermesRequests.length === 1)
  const followup = '再检查上一段的镜头时长。'
  const queued = page.getByRole('region', { name: '排队消息' }).getByText(followup, { exact: true })
  await input.fill(followup)
  await send.click()
  await queued.waitFor()
  await page.evaluate(() => runtimeFixture.publish('missing'))
  await download.waitFor()
  await page.evaluate(() => nativeCanvasFixture.finishHermes('第一条已完成'))
  await page.getByText('第一条已完成', { exact: true }).waitFor()
  await send.waitFor()
  await queued.waitFor()
  assert.equal(await page.evaluate(() => nativeCanvasAudit.hermesRequests.length), 1)
  assert.deepEqual(await page.evaluate(() => runtimeFixture.downloads), [])
  await page.evaluate(() => runtimeFixture.publish('ready'))
  await page.waitForFunction(() => nativeCanvasAudit.hermesRequests.length === 2)
  await queued.waitFor({ state: 'hidden' })
  assert.ok(await page.evaluate(text => nativeCanvasAudit.hermesRequests[1].prompt.includes(text), followup))
  await page.evaluate(() => nativeCanvasFixture.finishHermes('第二条已完成'))
  await page.getByText('第二条已完成', { exact: true }).waitFor()
  console.log('PASS: the previous turn cannot drain its queued follow-up until Hermes becomes ready again.')

  await open('missing')
  await download.waitFor()
  await page.getByRole('button', { name: '选择本机智能体', exact: true }).click()
  await page.getByRole('combobox', { name: '本机对话模型' }).selectOption('fixture-a')
  await runtime.waitFor({ state: 'hidden' })
  await input.fill('本机对话')
  await send.click()
  await page.waitForFunction(() => nativeCanvasAudit.requests.length === 1)
  assert.equal(await page.evaluate(() => nativeCanvasAudit.requests[0].agent), 'codex')
  assert.deepEqual(await page.evaluate(() => runtimeFixture.downloads), [])
  assert.equal(await page.evaluate(() => nativeCanvasAudit.hermesRequests.length), 0)
  console.log('PASS: missing Hermes does not block native assistants.')
})
