import assert from 'node:assert/strict'
import path from 'node:path'
import { require as loadTs } from 'tsx/cjs/api'
import { withProductionFixture } from './productionFixture.mjs'

const { readCanvas } = loadTs('../../electron/capabilityCore/canvasGraph.ts', import.meta.url)
const { canvasReadView } = loadTs('../../electron/capabilityCore/canvasReadView.ts', import.meta.url)

await withProductionFixture('tests/ux/canvas-native-assistant.fixture.tsx', 'canvas-native-attachments', async (page, { base, output }) => {
  await page.goto(base + '?attachments=1')
  await page.getByText('Hermes 保存的原对话', { exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: '添加附件或 Skill', exact: true }).count(), 0)
  await page.getByRole('button', { name: '添加文件', exact: true }).waitFor()
  await page.getByRole('button', { name: '选择本机智能体', exact: true }).click()
  const composer = page.locator('.canvas-assistant__composer')
  const input = page.getByRole('textbox', { name: '画布助手输入' })
  await page.waitForFunction(() => document.querySelector('textarea[aria-label="画布助手输入"]')?.disabled === false)
  const addFiles = async files => {
    const opening = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: '添加文件', exact: true }).click()
    await (await opening).setFiles(files)
  }
  const finish = async text => {
    await page.evaluate(text => nativeCanvasFixture.emit({ type: 'result', result: { text } }), text)
    await page.getByText(text, { exact: true }).waitFor()
  }
  await addFiles([
    { name: 'schema.sql', mimeType: 'application/sql', buffer: Buffer.from('SELECT name FROM characters;') },
    { name: '剧本.md', mimeType: 'text/markdown', buffer: Buffer.from('甲：原样保留。') },
  ])
  await composer.getByText('schema.sql', { exact: true }).waitFor()
  await page.waitForFunction(() => nativeCanvasAudit.uploaded.length === 2)
  await input.fill('读取附件，SQL 不要执行。')
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await page.waitForFunction(() => nativeCanvasAudit.requests.length === 1)
  const first = await page.evaluate(() => nativeCanvasAudit.requests[0])
  assert.deepEqual(first.attachments.map(file => file.fileName), ['schema.sql', '剧本.md'])
  assert.deepEqual(first.skillIds, [])
  assert.deepEqual(await page.evaluate(() => nativeCanvasAudit.imports), [])
  await finish('文档读取请求已收到。')
  assert.equal(await composer.getByText('schema.sql', { exact: true }).count(), 0)
  assert.equal(await page.getByText('schema.sql', { exact: true }).count(), 1)

  // The production pointer hook must hit the composer before treating it as canvas empty space.
  await page.evaluate(() => nativeCanvasFixture.seedCanvas([{ id: 'script-node', kind: 'text', title: '新剧本', prompt: '续写要求不属于正文',
    contentJson: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '乙：这句不能丢。' }] }] },
    position: { x: 30, y: 30 }, size: { width: 300, height: 230 }, categoryId: 'text' }], []))
  await input.fill('已有草稿保留')
  const handle = await page.getByRole('button', { name: '拖出节点引用线' }).boundingBox()
  const destination = await input.boundingBox()
  assert.ok(handle && destination)
  await page.mouse.move(handle.x + 10, handle.y + 10)
  await page.mouse.down()
  await page.mouse.move(destination.x + 20, destination.y + 15, { steps: 8 })
  await page.mouse.up()
  const subject = page.locator('.pet-dialog__subject')
  await subject.getByText('新剧本', { exact: true }).waitFor()
  assert.equal(await composer.locator('[data-attachment-status]').count(), 0)
  await page.screenshot({ path: path.join(output, 'native-attachments-composer.png'), fullPage: true })
  assert.equal(await input.inputValue(), '已有草稿保留')
  assert.equal(await page.evaluate(() => nativeCanvasAudit.emptyDrops), 0)
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await page.waitForFunction(() => nativeCanvasAudit.requests.length === 2)
  const nodeRequest = await page.evaluate(() => nativeCanvasAudit.requests[1])
  assert.ok(!nodeRequest.attachments?.length)
  assert.deepEqual(nodeRequest.selectedNodeIds, ['script-node'])
  assert.equal(nodeRequest.canvasFocus.source, 'wire')
  assert.equal(await page.evaluate(() => nativeCanvasAudit.uploaded.length), 2)
  const snapshot = await page.evaluate(() => nativeCanvasFixture.canvasState())
  const [nodeId] = nodeRequest.selectedNodeIds
  const detail = canvasReadView(readCanvas({ ...snapshot, edges: [] }, nodeId), { nodeId }, { nativeOverview: true })
  assert.equal(detail.prompt, '乙：这句不能丢。')
  await finish('节点引用已收到。')
  await subject.waitFor({ state: 'detached' })

  // Start rejection keeps the uploaded file available for retry; no text is required.
  await addFiles({ name: '待重试.txt', mimeType: 'text/plain', buffer: Buffer.from('不要丢附件') })
  await composer.getByText('待重试.txt', { exact: true }).waitFor()
  await page.evaluate(() => { nativeCanvasAudit.rejectNextStart = true })
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await page.getByText(/测试拒收：模型暂不可用/).waitFor()
  await composer.getByText('待重试.txt', { exact: true }).waitFor()
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await page.waitForFunction(() => nativeCanvasAudit.requests.length === 4)
  assert.equal((await page.evaluate(() => nativeCanvasAudit.requests.at(-1))).attachments[0].fileName, '待重试.txt')

  // A queued attachment must wait for a new turn, never go through text-only steer.
  await addFiles({ name: 'clip.mp4', mimeType: 'video/mp4', buffer: Buffer.from('isolated video upload fixture') })
  await input.fill('接下来查看这段视频')
  await page.getByRole('button', { name: '发送', exact: true }).click()
  assert.equal(await page.evaluate(() => nativeCanvasAudit.requests.length), 4)
  assert.equal(await page.evaluate(() => nativeCanvasAudit.steers.length), 0)
  await finish('重试成功。')
  await page.waitForFunction(() => nativeCanvasAudit.requests.length === 5)
  assert.equal((await page.evaluate(() => nativeCanvasAudit.requests.at(-1))).attachments[0].fileName, 'clip.mp4')
  await finish('视频读取请求已收到。')

  // Files stay visible until IPC accepts them, but cannot leak into the next message meanwhile.
  await addFiles({ name: '本轮专用.txt', mimeType: 'text/plain', buffer: Buffer.from('只属于当前消息') })
  await composer.locator('[data-attachment-status="ready"]').waitFor()
  await page.evaluate(() => { nativeCanvasAudit.deferNextStart = true })
  await input.fill('这是当前轮的文件')
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await page.waitForFunction(() => nativeCanvasAudit.requests.length === 6)
  await composer.getByText('本轮专用.txt', { exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: '发送', exact: true }).count(), 0)
  await input.fill('下一条不要复用之前的附件')
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await page.getByRole('region', { name: '排队消息' }).getByText('下一条不要复用之前的附件', { exact: true }).waitFor()
  assert.equal(await page.getByRole('region', { name: '排队消息' }).getByText('本轮专用.txt', { exact: true }).count(), 0)
  await page.evaluate(() => nativeCanvasFixture.finishStart())
  await composer.getByText('本轮专用.txt', { exact: true }).waitFor({ state: 'detached' })
  await finish('当前文件已收到。')
  await page.waitForFunction(() => nativeCanvasAudit.requests.length === 7)
  assert.deepEqual((await page.evaluate(() => nativeCanvasAudit.requests.at(-1))).attachments || [], [])
  await finish('下一条没有继承附件。')

  // A reservation failure precedes model startup. Keep the original draft
  // and image ready for an explicit retry, without exposing Electron internals.
  await addFiles(path.resolve('resources/onboarding-demo/shot-2.jpg'))
  await composer.locator('[data-attachment-status="ready"]').waitFor()
  await input.fill('请描述附件里的场景')
  await page.evaluate(() => {
    const api = window.oxlycDesktop.nativeCanvas
    const reserve = api.reserveTurn
    api.reserveTurn = async () => {
      api.reserveTurn = reserve
      throw new Error("Error invoking remote method 'oxlyc:native-canvas:reserve-turn': Error: 窗口未关联项目，消息未发送。")
    }
  })
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await page.getByText('窗口未关联项目，消息未发送。', { exact: true }).waitFor()
  assert.equal(await page.getByText(/Error invoking remote method/).count(), 0)
  assert.equal(await input.inputValue(), '请描述附件里的场景')
  assert.equal(await page.evaluate(() => nativeCanvasAudit.requests.length), 7)
  await composer.locator('[data-attachment-status="ready"]').waitFor()
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await page.waitForFunction(() => nativeCanvasAudit.requests.length === 8)
  const retried = await page.evaluate(() => nativeCanvasAudit.requests.at(-1))
  assert.equal(retried.message, '请描述附件里的场景')
  assert.deepEqual(retried.attachments.map(file => file.fileName), ['shot-2.jpg'])
  await finish('已收到重试的图片。')

  await page.evaluate(() => nativeCanvasFixture.installSkill())
  await page.getByRole('button', { name: 'Skill', exact: true }).click()
  await page.getByRole('button', { name: 'Skill 详情 我的写作 Skill' }).click()
  await page.getByRole('button', { name: '删除 Skill 我的写作 Skill', exact: true }).click()
  await page.getByRole('dialog', { name: '选择 Skill' }).getByRole('button', { name: '取消', exact: true }).click()
  assert.deepEqual(await page.evaluate(() => nativeCanvasAudit.deletedSkills), [])
  await page.getByRole('button', { name: '删除 Skill 我的写作 Skill', exact: true }).click()
  await page.getByRole('button', { name: '确认删除', exact: true }).click()
  await page.waitForFunction(() => nativeCanvasAudit.deletedSkills.includes('import-file'))
  assert.equal(await page.getByRole('radio', { name: /我的写作 Skill/ }).count(), 0)
  assert.equal(await page.getByRole('button', { name: /删除 Skill 文字整理/ }).count(), 0)
  await page.keyboard.press('Escape')

  // A late upload may complete in its original draft, but cannot enter another canvas.
  await page.evaluate(() => { nativeCanvasAudit.deferNextUpload = true })
  await addFiles({ name: '迟到.md', mimeType: 'text/markdown', buffer: Buffer.from('原画布的资料') })
  await page.waitForFunction(() => nativeCanvasAudit.uploaded.some(file => file.fileName === '迟到.md'))
  await page.evaluate(() => nativeCanvasFixture.switchCanvas('canvas-two'))
  await page.evaluate(() => nativeCanvasFixture.finishUpload())
  assert.equal(await page.locator('.canvas-assistant__composer').getByText('迟到.md', { exact: true }).count(), 0)
  assert.equal(await page.evaluate(() => nativeCanvasAudit.hermesRequests.length), 0)
  await page.screenshot({ path: path.join(output, 'native-attachments.png'), fullPage: true })
})
