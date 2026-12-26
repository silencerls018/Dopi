import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-native-assistant.fixture.tsx', 'canvas-direct-api', async (page, { base, output }) => {
  await page.goto(base + '?direct=1&receipts=1')
  const direct = page.getByRole('button', { name: 'Dopi API', exact: true })
  const model = page.getByRole('combobox', { name: 'Dopi API 对话模型' })
  const input = page.getByRole('textbox', { name: '画布助手输入' })
  await page.getByText('Hermes 保存的原对话', { exact: true }).waitFor()
  await direct.click()
  await model.selectOption({ label: 'Hermes 测试模型 B' })
  await page.waitForFunction(() => document.querySelector('select[aria-label="Dopi API 对话模型"]')?.value.includes('hermes-b'))
  async function send(text, index) {
    await input.fill(text)
    await page.getByRole('button', { name: '发送', exact: true }).click()
    await page.waitForFunction(n => nativeCanvasAudit.requests.length === n, index)
    return page.evaluate(n => nativeCanvasAudit.requests[n - 1], index)
  }
  const text = '帮我把分镜规则做成一个可导入的 Skill'
  const first = await send(text, 1)
  assert.equal(first.agent, undefined)
  assert.equal(first.model, 'hermes-b')
  assert.equal(first.reasoningEffort, undefined)
  assert.deepEqual(first.directApi, { vendorKey: 'fixture-api', modelKey: 'hermes-b', history: [] })
  assert.ok(first.canvasTurnToken)
  assert.match(await page.evaluate(() => nativeCanvasAudit.reservations[0].roleId), /^canvas-native-dopi:/)
  const fileName = 'shot-rules.zip'
  await page.evaluate(fileName => {
    nativeCanvasFixture.emit({ type: 'canvas-activity', activity: { id: 'package', label: '交付文件',
      toolName: 'oxlyc_workspace', status: 'done', startedAt: 4, finishedAt: 5,
      deliveredFile: { projectId: 'native-fixture', fileName, bytes: 965 } } })
    nativeCanvasFixture.emit({ type: 'result', result: { text: '已打包分镜规则。' } })
  }, fileName)
  await page.getByText('已打包分镜规则。', { exact: true }).waitFor()
  await page.getByRole('button', { name: '打开文件：' + fileName, exact: true }).click()
  await page.screenshot({ path: path.join(output, 'direct.png') })
  assert.equal((await page.evaluate(() => nativeCanvasAudit.fileActions))[0].path, './exports/画布助手/' + fileName)
  const second = await send('再加一条按秒估时的规则', 2)
  assert.deepEqual(second.directApi.history, [{ role: 'user', content: text }, { role: 'assistant', content: '已打包分镜规则。' }])
  await page.getByRole('button', { name: '停止回复' }).click()
  await page.waitForFunction(() => nativeCanvasAudit.cancelled.length === 1)
  await page.locator('.canvas-assistant__hermes-mode', { hasText: 'Hermes' }).click()
  await page.getByText('Hermes 保存的原对话', { exact: true }).waitFor()
  assert.equal(await page.getByRole('combobox', { name: 'Hermes 对话模型' }).inputValue(), JSON.stringify(['fixture-api','hermes-a']))
  await direct.click()
  await page.getByText('已打包分镜规则。', { exact: true }).waitFor()
  assert.equal(await model.inputValue(), JSON.stringify(['fixture-api','hermes-b']))
  assert.equal(await page.evaluate(() => nativeCanvasAudit.hermesRequests.length), 0)

  await send('来给我这个拆资产，重新拆，之前的都不要', 3)
  await page.evaluate(() => {
    nativeCanvasFixture.emit({ type: 'canvas-activity', activity: { id: 'boards', label: '场次画布已就绪',
      kind: 'notice', toolName: 'canvas.scriptBoards', status: 'done', message: '沿用 57 个场次画布' } })
    nativeCanvasFixture.emit({ type: 'error', message: '模型接口未接受工具定义（HTTP 400）。模型尚未调用具体的画布工具。' })
  })
  await page.getByText(/模型接口未接受工具定义/).first().waitFor()
  await input.fill('你要调用什么工具才拒绝了？')
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await page.getByText(/执行记录里没有具体工具的调用回执/).first().waitFor({ timeout: 5000 })
  assert.equal(await page.evaluate(() => nativeCanvasAudit.requests.length), 3)
  const fourth = await send('成品呢', 4)
  await page.evaluate(({ projectId, canvasId, threadId }) => {
    window.oxlycDesktop.workspace.pendingAssistantFile = async request => {
      if (request.threadId !== threadId || request.canvasId !== canvasId || request.projectId !== projectId)
        throw new Error('unexpected scope')
      return request.action === 'check' ? { status: 'pending' } : { status: 'saved', fileName: '清单 (2).md', bytes: 92 }
    }
    nativeCanvasFixture.emit({ type: 'canvas-activity', activity: { id: 'proposed', status: 'error', label: '导出文件到项目',
      toolName: 'oxlyc_workspace', message: 'Dopi 未确认是否需要导出，文件尚未保存。',
      pendingFile: { id: crypto.randomUUID(), projectId, canvasId, fileName: '清单.md', bytes: 92, expiresAt: Date.now() + 60_000 } } })
    nativeCanvasFixture.emit({ type: 'result', result: { text: '文件尚未保存。请在草稿卡上点击“保存到项目”。' } })
  }, fourth)
  await page.getByRole('button', { name: '保存到项目', exact: true }).click({ timeout: 5000 })
  await page.getByRole('button', { name: '在文件夹中显示：清单 (2).md', exact: true }).click({ timeout: 5000 })
  await page.locator('.canvas-chat__body').getByText('文件已保存。', { exact: true }).waitFor({ timeout: 5000 })
  assert.equal(await page.getByText(/文件尚未保存/).count(), 0)
  assert.equal(await page.evaluate(() => nativeCanvasAudit.fileActions.at(-1).path), './exports/画布助手/清单 (2).md')
  assert.equal(await page.evaluate(() => nativeCanvasAudit.requests.length), 4)
})
