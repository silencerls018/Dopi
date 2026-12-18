// Real OS drag data in Chromium. The fixture replaces the desktop packer,
// project storage and both model transports. No files or skills are installed.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { zipSync } from 'fflate'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-native-assistant.fixture.tsx', 'canvas-skill-folder-drop', async (page, { base, output }) => {
  page.setDefaultTimeout(8000)
  const root = await fs.mkdtemp(path.join(output, 'drop-'))
  const name = '分镜示例-master'
  const skill = path.join(root, name)
  const ordinary = path.join(root, '普通目录')
  const note = path.join(root, '备注.txt')
  const entries = {
    'SKILL.md': Buffer.from('# 分镜示例\n查看 references/构图.md'),
    'references/构图.md': Buffer.from('保留远景。'),
    'agents/openai.yaml': Buffer.from('interface:\n  display_name: 分镜示例'),
  }
  const bytes = Array.from(zipSync(entries))
  try {
    await Promise.all([fs.mkdir(ordinary), ...['references', 'agents'].map(dir => fs.mkdir(path.join(skill, dir), { recursive: true }))])
    await Promise.all([fs.writeFile(note, '测试备注'), fs.writeFile(path.join(ordinary, '草稿.txt'), '不应导入'),
      ...Object.entries(entries).map(([key, data]) => fs.writeFile(path.join(skill, key), data))])
    await page.goto(base + '?attachments=1')
    await page.getByText('Hermes 保存的原对话', { exact: true }).waitFor()
    await page.evaluate(({ name, bytes, count }) => {
      nativeCanvasAudit.folders = []
      window.oxlycDesktop.nativeCanvas.prepareSkillFolder = async (file, projectId) => {
        nativeCanvasAudit.folders.push([file instanceof File, file.name, projectId])
        if (file.name !== name) return { ok: false, error: '请选择包含 SKILL.md 的文件夹。' }
        if (nativeCanvasAudit.deferPacking) await new Promise(resolve => { nativeCanvasAudit.finishPacking = resolve })
        return { ok: true, bytes: new Uint8Array(bytes), count }
      }
    }, { name, bytes, count: Object.keys(entries).length })
    const cdp = await page.context().newCDPSession(page)
    const drop = async (target, files) => {
      await target.waitFor()
      const box = await target.boundingBox()
      assert.ok(box && box.width && box.height)
      for (const type of ['dragEnter', 'dragOver', 'drop']) await cdp.send('Input.dispatchDragEvent', {
        type, x: box.x + box.width / 2, y: box.y + box.height / 2, data: { items: [], files, dragOperationsMask: 1 },
      })
    }
    const composer = page.locator('.canvas-assistant__composer')
    const input = page.getByRole('textbox', { name: '画布助手输入' })
    const send = page.getByRole('button', { name: '发送', exact: true })
    const ready = file => composer.locator('[data-attachment-status="ready"]').filter({ hasText: file })
    const draft = '看看这些资料，保留草稿。'
    await input.fill(draft)
    await drop(input, [ordinary])
    await page.getByText(/SKILL\.md/).first().waitFor()
    assert.equal(await composer.locator('[data-attachment-status]').count(), 0)
    assert.equal(await send.isEnabled(), true)
    assert.equal(await input.inputValue(), draft)
    assert.equal(await page.evaluate(() => nativeCanvasAudit.uploaded.length), 0)

    // Removing the chip before the packer returns must cancel local import.
    await page.evaluate(() => { nativeCanvasAudit.deferPacking = true })
    await drop(input, [skill])
    await composer.getByText('正在打包 Skill…').waitFor()
    assert.equal(await send.isDisabled(), true)
    await composer.locator('[data-attachment-status="uploading"] button').click()
    await page.evaluate(() => {
      nativeCanvasAudit.deferPacking = false
      nativeCanvasAudit.finishPacking()
      nativeCanvasAudit.deferNextUpload = true
    })
    assert.equal(await send.isEnabled(), true)

    await drop(input, [skill])
    await page.waitForFunction(() => nativeCanvasAudit.uploaded.length === 1)
    assert.equal(await send.isDisabled(), true)
    await page.evaluate(() => nativeCanvasFixture.finishUpload())
    await ready(name + '.zip').waitFor()
    assert.match(await ready(name + '.zip').innerText(), /3 个文件/)
    assert.equal(await composer.locator('[role="alert"]').count(), 0)
    assert.equal(await input.inputValue(), draft)
    assert.equal(await composer.locator('[data-attachment-status]').count(), 1)
    assert.deepEqual(await page.evaluate(() => nativeCanvasAudit.folders), [
      [true, '普通目录', 'native-fixture'], [true, name, 'native-fixture'], [true, name, 'native-fixture'],
    ])
    assert.deepEqual(await page.evaluate(() => nativeCanvasAudit.uploaded.map(file => [
      file.fileName, file.contentType, Array.from(new Uint8Array(file.bytes)),
    ])), [[name + '.zip', 'application/zip', bytes]])
    assert.deepEqual(await page.evaluate(() => [
      nativeCanvasAudit.imports.length, nativeCanvasAudit.hermesRequests.length, nativeCanvasAudit.requests.length,
    ]), [0, 0, 0])
    await send.click()
    await page.waitForFunction(() => nativeCanvasAudit.hermesRequests.length === 1)
    assert.deepEqual(await page.evaluate(() => nativeCanvasAudit.hermesRequests[0].attachments.map(a => a.fileName)), [name + '.zip'])
    await page.evaluate(() => nativeCanvasFixture.finishHermes('已收到附件。'))
    await page.getByText('已收到附件。', { exact: true }).waitFor()

    // The panel outside the composer uses a separate drag handler. A normal
    // file in the same drop must go through the ordinary upload exactly once.
    await page.getByRole('button', { name: '选择本机智能体', exact: true }).click()
    await input.fill('核对分镜资料。')
    await drop(page.locator('.canvas-assistant__messages'), [skill, note])
    await ready(name + '.zip').waitFor()
    await ready('备注.txt').waitFor()
    assert.deepEqual(await page.evaluate(() => nativeCanvasAudit.folders.slice(3)), [[true, name, 'native-fixture']])
    assert.equal(await page.evaluate(() => nativeCanvasAudit.uploaded.length), 3)
    assert.equal(await page.evaluate(() => nativeCanvasAudit.requests.length), 0)
    await send.click()
    await page.waitForFunction(() => nativeCanvasAudit.requests.length === 1)
    assert.deepEqual(await page.evaluate(() => nativeCanvasAudit.requests[0].attachments.map(a => a.fileName)), [name + '.zip', '备注.txt'])
    assert.deepEqual(await page.evaluate(() => nativeCanvasAudit.imports), [])
  } finally {
    const [target, parent] = await Promise.all([fs.realpath(root), fs.realpath(output)])
    assert.equal(path.dirname(target), parent)
    assert.equal(path.basename(target), path.basename(root))
    await fs.rm(root, { recursive: true, force: true })
  }
})
