import assert from 'node:assert/strict'

// Pause after the provider accepts the third image. Only the provider IPC is stubbed.
export function installResumeFixture(ipcMain) {
  const state = globalThis.dramaResumeFixture = { submissions: [], queries: [] }
  const register = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = (channel, handler) => register(channel, async (...args) => {
    const payload = args[1]
    if (channel === 'oxlyc:tasks:run' && payload.vendor === 'drama-fixture-a' && payload.request.kind === 'text_to_image') {
      const { prompt, kind } = payload.request
      state.submissions.push(prompt)
      if (state.interrupt && state.submissions.length === 3) {
        return { id: 'original-third-image', kind, status: 'running', assets: [], raw: {} }
      }
      return { id: 'image-' + prompt, kind, status: 'succeeded', assets: [{ type: 'image', url: state.url }], raw: {} }
    }
    if (channel === 'oxlyc:tasks:result' && payload.taskId === 'original-third-image') {
      state.queries.push(payload.taskId)
      if (state.interrupt) return new Promise(() => {})
      return { result: { id: payload.taskId, kind: 'text_to_image', status: 'succeeded', assets: [{ type: 'image', url: state.url }], raw: {} } }
    }
    return handler(...args)
  })
}

export async function verifyGenerationResume({ app, page, lib, restart }) {
  const project = 'drama-ui-test'
  const names = ['春站', '夏站', '秋站', '冬站', '终站']
  const raw = { meta: { title: '车站验收' }, roles: [], rows: [],
    scene_index: names.map((name, i) => ({ sc: String(i + 1), scname: name, scenes: [name] })),
    assets: { 人物资产: [], 场景资产: names.map((name, i) => [name, String(i + 1), name + '的站台。']), 道具资产: [] } }
  const open = () => page.getByRole('button', { name: '全剧资产库', exact: true }).click()
  const button = name => lib.getByRole('button', { name, exact: true })
  const url = await page.evaluate(async project => {
    const canvas = document.createElement('canvas')
    return (await window.oxlycDesktop.dramaAssets.image(project, '站台.png', canvas.toDataURL())).url
  }, project)
  await app.evaluate((_, url) => Object.assign(globalThis.dramaResumeFixture, { url, interrupt: true }), url)
  await open()
  await button('导入已有工作稿').click()
  await lib.locator('.drama-file input').setInputFiles({ name: '车站.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(raw)) })
  await button('铺入资产库').click()
  await button('生成全剧缺失素材').click()
  const plan = lib.getByRole('region', { name: '批量出图计划', exact: true })
  await plan.locator('.node-inline-composer__model').click()
  await lib.getByRole('option', { name: /参数验收单图/ }).click()
  await button('核对生成清单').click()
  await button('确认生成 5 项').click()
  const waitForDocument = async (matches, description) => {
    const deadline = Date.now() + 25000
    while (Date.now() < deadline) {
      const doc = await page.evaluate(async p => (await window.oxlycDesktop.dramaAssets.read(p)).document, project)
      if (doc && matches(doc)) return doc
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    throw Error('Timed out waiting for ' + description)
  }
  const before = await waitForDocument(doc => {
    const batch = Object.values(doc.generationBatches ?? {})[0]
    return batch?.remaining.length === 3 && doc.generation[batch.remaining[0]]?.query?.taskId === 'original-third-image'
  }, 'the persisted original provider receipt')
  const batch = Object.values(before.generationBatches)[0]
  const original = await app.evaluate(() => globalThis.dramaResumeFixture.submissions)
  assert.equal(original.length, 3)
  const later = batch.remaining.slice(1).map(id => batch.writing[id].prompt)
  assert.deepEqual(new Set([...original, ...later]), new Set(raw.assets.场景资产.map(row => row[2])))
  const next = await restart()
  app = next.app
  page = next.page
  lib = page.locator('dialog.drama-workspace')
  await app.evaluate((_, url) => { globalThis.dramaResumeFixture.url = url }, url)
  await open()
  const resume = button('继续本批出图')
  await resume.waitFor()
  await lib.getByRole('status').filter({ hasText: '剩余 3/5 项' }).waitFor()
  assert.deepEqual(await app.evaluate(() => globalThis.dramaResumeFixture.submissions), [])
  await resume.click()
  await waitForDocument(doc => Object.keys(doc.generationBatches).length === 0 &&
    Object.values(doc.generation).filter(record => record.selected).length === 5, 'five saved images')
  assert.deepEqual(await app.evaluate(() => globalThis.dramaResumeFixture.queries), ['original-third-image'])
  assert.deepEqual(await app.evaluate(() => globalThis.dramaResumeFixture.submissions), later)
  await resume.waitFor({ state: 'hidden' })
  console.log('Verified desktop restart at the third of five confirmed images, original task recovery and ordered submission of only the final two.')
}
