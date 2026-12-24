import assert from 'node:assert/strict'
import { studioControls } from './drama-portrait-studio.mjs'

// Runs in the isolated Electron main process. Pause the real renderer at IPC
// boundaries so closing never depends on how fast a local model responds.
export function installCloseFixture(ipcMain) {
  const state = globalThis.dramaCloseFixture = { calls: { read: 0, write: 0, image: 0 }, gates: {} }
  const pause = async kind => {
    state.calls[kind]++
    const gate = state.gates[kind]
    if (!gate || gate.entered) return
    gate.entered = true
    await new Promise(resolve => { gate.release = resolve })
  }
  const register = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = (channel, handler) => register(channel, async (...args) => {
    if (channel === 'oxlyc:drama-assets:bind-writing-skill') await pause('read')
    const payload = args[1]
    if (channel === 'oxlyc:tasks:run' && payload.vendor?.startsWith('drama-fixture-')) {
      const { kind, prompt } = payload.request
      if (kind === 'chat') {
        await pause('write')
        if (payload.request.extras?.textTaskPurpose !== 'drama-skill') throw Error('Missing skill writing timeout policy')
        if (state.failNextWrite) {
          state.failNextWrite = false
          throw Error('文本生成超时（120 秒内未收到模型输出），已中断。请重试或更换模型。')
        }
        const cards = JSON.parse(prompt.trim().split('\n').at(-1))
        const assets = cards.map(({ id }) => ({ id, prompt: '蓝色纸质车票，票角有一道折痕。' }))
        return { kind, status: 'succeeded', assets: [], raw: { choices: [{ message: { content: JSON.stringify({ assets }) } }] } }
      }
      if (kind === 'text_to_image') {
        await pause('image')
        return { id: 'close-test-image', kind, status: 'succeeded', assets: [{ type: 'image', url: state.imageUrl }], raw: {} }
      }
    }
    return handler(...args)
  })
}

export async function verifyGenerationClose({ app, page, lib, sample }) {
  await page.setViewportSize({ width: 1140, height: 700 })
  const openLibrary = () => page.getByRole('button', { name: '全剧资产库', exact: true }).click()
  const closeLibrary = () => lib.getByRole('button', { name: '关闭全剧资产库', exact: true }).click()
  const openPlan = async (asset = '车票') => {
    await lib.getByRole('button', { name: '查看 ' + asset, exact: true }).click()
    await lib.getByRole('button', { name: '生成图片', exact: true }).click()
  }
  const plan = lib.getByRole('region', { name: '批量出图计划', exact: true })
  const studio = studioControls(plan)
  const preview = plan.getByRole('button', { name: '写词并预览 · 1 项', exact: true })
  const review = lib.getByRole('region', { name: '确认生图提示词', exact: true })
  const resume = lib.getByRole('button', { name: /查看写词预览/ })
  const arm = kind => app.evaluate((_, k) => { globalThis.dramaCloseFixture.gates[k] = {} }, kind)
  const release = kind => app.evaluate((_, k) => {
    const gates = globalThis.dramaCloseFixture.gates
    gates[k].release()
    delete gates[k]
  }, kind)
  const entered = async kind => {
    await app.evaluate(async (_, k) => {
      const deadline = Date.now() + 8000
      while (!globalThis.dramaCloseFixture.gates[k]?.entered) {
        if (Date.now() > deadline) throw Error('Test request did not reach ' + k)
        await new Promise(resolve => setTimeout(resolve, 25))
      }
    }, kind)
  }
  const counts = () => app.evaluate(() => globalThis.dramaCloseFixture.calls)
  const selectWriter = async () => {
    await studio.choose('cinematic-director')
    const writer = await studio.openWriter()
    const busyHermes = writer.getByRole('button', { name: /Hermes.*画布使用中/ })
    await busyHermes.waitFor()
    assert.ok(await busyHermes.isDisabled())
    await writer.getByRole('group', { name: '文本模型 API' }).getByRole('button', { name: /验收连接 B/ }).click()
    await plan.locator('.node-inline-composer__model').click()
    await lib.locator('.drama-parameter-popovers').getByRole('option', { name: /参数验收单图/ }).click()
  }
  await openLibrary()
  await lib.getByRole('button', { name: '导入已有工作稿', exact: true }).click()
  await lib.locator('.drama-file input').setInputFiles({
    name: 'sample.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(sample)),
  })
  await lib.getByRole('button', { name: '铺入资产库', exact: true }).click()
  const url = await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
    return (await window.oxlycDesktop.dramaAssets.image('drama-ui-test', 'result.png', await blob.arrayBuffer())).url
  })
  await app.evaluate((_, url) => {
    globalThis.dramaCloseFixture.imageUrl = url
    globalThis.dramaCanvasUsage = [{ agent: 'hermes', purpose: 'canvas' }]
  }, url)
  await openPlan()
  await selectWriter()
  await plan.locator('[data-inline-output="count"]').click()
  const parameters = lib.locator('[data-generation-parameter-panel]')
  await parameters.waitFor()
  // The Electron test harness disables OS close confirmation so cleanup can exit.
  // Deliver the same request emitted by windowCloseConfirmation to the real UI.
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].webContents.send('oxlyc:window:close-request', { requestId: 'parameter-menu-exit' })
  })
  const exit = page.getByRole('dialog', { name: '关闭 Dopi？' })
  await exit.waitFor()
  await page.keyboard.press('Escape')
  await exit.waitFor({ state: 'hidden' })
  assert.ok(await parameters.isVisible(), 'Cancelling app exit keeps the parameter menu open')
  await page.keyboard.press('Escape')
  await parameters.waitFor({ state: 'hidden' })
  assert.ok(await plan.isVisible())
  await arm('read')
  await arm('write')
  await preview.click()
  await entered('read')
  await plan.getByRole('status').filter({ hasText: '正在读取写词 Skill' }).waitFor()
  await plan.locator('.drama-batch-body').evaluate(el => { el.scrollTop = el.scrollHeight })
  const headerClose = plan.locator('header').getByRole('button', { name: '关闭', exact: true })
  for (const control of [headerClose, lib.getByRole('button', { name: '关闭全剧资产库', exact: true })]) {
    await control.waitFor()
    assert.ok(await control.evaluate(button => {
      const rect = button.getBoundingClientRect()
      return button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
    }), 'Close control remains visible and clickable while the chooser scrolls')
  }
  await headerClose.click()
  await plan.waitFor({ state: 'hidden' })
  await resume.click()
  await plan.getByRole('status').filter({ hasText: '正在读取写词 Skill' }).waitFor()
  await release('read')
  await entered('write')
  await closeLibrary()
  await lib.waitFor({ state: 'detached' })
  await openLibrary()
  await resume.click()
  await plan.waitFor()
  await page.keyboard.press('Escape')
  await plan.waitFor({ state: 'hidden' })
  await openPlan('林岚')
  await plan.getByRole('heading', { name: /林岚/ }).first().waitFor()
  assert.equal(await plan.getByRole('button', { name: '取消写词' }).count(), 0)
  assert.equal(await lib.locator('.drama-preview-conflict').count(), 0)
  await headerClose.click()
  await plan.waitFor({ state: 'hidden' })
  await lib.locator('.drama-analysis-tasks').filter({ hasText: '车票' }).waitFor()
  await closeLibrary()
  await release('write')
  await openLibrary()
  await resume.click()
  await review.waitFor()
  const reviewPlan = review.locator('.studio-preview')
  const reviewSettings = review.locator('.drama-image-parameters')
  const prompt = reviewPlan.getByRole('textbox', { name: '成品提示词', exact: true })
  assert.equal(await prompt.inputValue(), '蓝色纸质车票，票角有一道折痕。')
  assert.ok(await prompt.isEditable())
  assert.ok(await reviewSettings.locator('.node-inline-composer__model').isDisabled())
  const editor = await reviewPlan.boundingBox()
  const settings = await reviewSettings.boundingBox()
  assert.ok(editor && settings && editor.y + editor.height <= settings.y + 1, 'The studio keeps the editor above generation settings')
  await review.getByRole('button', { name: '关闭', exact: true }).click()
  await review.waitFor({ state: 'hidden' })
  await resume.click()
  await review.waitFor()
  assert.equal((await counts()).write, 1)
  assert.equal((await counts()).image, 0)
  const edited = '蓝色纸质车票，票角有一道折痕，票面没有文字。'
  await prompt.fill(edited)
  await prompt.blur()
  await page.waitForFunction(async text => {
    const { document } = await window.oxlycDesktop.dramaAssets.read('drama-ui-test')
    return Object.values(document?.pendingImageWriting?.ready?.edits ?? {}).some(change => change.prompt === text)
  }, edited)
  // Keep the test's in-window library mode after discarding all renderer memory.
  await page.addInitScript(() => {
    const open = window.open.bind(window)
    window.open = (url, name, features) => name === 'oxlyc-drama-library' ? null : open(url, name, features)
  })
  await page.reload()
  await openLibrary()
  await resume.click()
  await review.waitFor()
  assert.equal(await prompt.inputValue(), edited)
  assert.equal((await counts()).write, 1)
  assert.equal((await counts()).image, 0)
  await arm('image')
  await review.getByRole('button', { name: '确认生成 1 项', exact: true }).click()
  await entered('image')
  await closeLibrary()
  await openLibrary()
  assert.equal((await counts()).image, 1)
  await openPlan('候车室')
  await selectWriter()
  await arm('write')
  await preview.click()
  await entered('write')
  await plan.getByRole('button', { name: '取消写词', exact: true }).click()
  await closeLibrary()
  await release('write')
  await openLibrary()
  await lib.getByRole('button', { name: '查看 候车室', exact: true }).waitFor()
  assert.equal(await resume.count(), 0)
  assert.equal((await counts()).image, 1)

  // Keep the ticket in flight while confirming a separate scene in the same project.
  await openPlan('候车室')
  await selectWriter()
  await app.evaluate(() => { globalThis.dramaCloseFixture.failNextWrite = true })
  await preview.click()
  const failure = plan.getByRole('alert')
  await failure.waitFor()
  assert.match(await failure.innerText(), /图片任务尚未提交.*120 秒/)
  assert.doesNotMatch(await failure.innerText(), /oxlyc:|Error invoking/)
  await closeLibrary()
  await openLibrary()
  await resume.click()
  await studio.checkSource('cinematic-director')
  const restoredWriter = await studio.openWriter()
  assert.equal(await restoredWriter.getByRole('group', { name: '文本模型 API' }).getByRole('button', { name: /验收连接 B/ }).getAttribute('aria-pressed'), 'true')
  await studio.closePicker()
  assert.equal((await counts()).image, 1)
  await plan.getByRole('button', { name: '重试写词', exact: true }).click()
  await review.waitFor()
  assert.equal((await counts()).image, 1)
  await review.getByRole('button', { name: '确认生成 1 项', exact: true }).click()
  await lib.locator('.drama-art[aria-label="查看 候车室"] img').waitFor()
  assert.equal((await counts()).image, 2)
  const statuses = () => page.evaluate(async () => {
    const { document } = await window.oxlycDesktop.dramaAssets.read('drama-ui-test')
    return ['车票', '候车室'].map(name => {
      const asset = document.library.assets.find(row => row.name === name)
      return document.generation[asset.id]?.status
    })
  })
  assert.deepEqual(await statuses(), ['running', 'ready'])
  await release('image')
  await lib.locator('.drama-art[aria-label="查看 车票"] img').waitFor()
  assert.deepEqual(await statuses(), ['ready', 'ready'])
  assert.equal((await counts()).image, 2)
  console.log('Verified close and cancellation during writing, preview recovery, and two separately confirmed assets generating concurrently and persisting both results.')
}
