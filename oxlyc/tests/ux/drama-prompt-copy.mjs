import assert from 'node:assert/strict'
import { studioControls } from './drama-portrait-studio.mjs'

// Keep the test out of the user's clipboard. Both documents have their own
// in-memory receiver so a write from the unfocused opener cannot pass.
function installClipboard() {
  window.promptCopies = []
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
    async writeText(value) {
      if (window.rejectPromptWrite) throw new DOMException('Mock clipboard denied', 'NotAllowedError')
      window.promptCopies.push(['primary', value])
    },
  } })
  const exec = document.execCommand.bind(document)
  document.execCommand = (command, ...args) => {
    if (command !== 'copy') return exec(command, ...args)
    if (window.rejectPromptFallback) return false
    const clipboardData = new DataTransfer()
    const event = new ClipboardEvent('copy', { clipboardData, bubbles: true, cancelable: true })
    if (document.activeElement.dispatchEvent(event)) return false
    window.promptCopies.push(['fallback', clipboardData.getData('text/plain')])
    return true
  }
}

export async function verifyPromptCopy({ app, page, native, sample, pageErrors }) {
  await page.evaluate(installClipboard)
  const opened = native && app.waitForEvent('window')
  await page.getByRole('button', { name: '全剧资产库', exact: true }).click()
  const owner = native ? await opened : page
  if (native) owner.on('pageerror', error => pageErrors.push(error.message))
  const lib = owner.locator('dialog.drama-workspace')
  const button = name => lib.getByRole('button', { name, exact: true })
  sample.assets.道具资产[0][2] = '中文：缺角车票\nEnglish: A paper ticket with a torn corner.'
  await button('导入已有工作稿').click()
  await lib.locator('.drama-file input').setInputFiles({
    name: 'sample.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(sample)),
  })
  await button('铺入资产库').click()
  await button('查看 车票').click()
  await button('生成图片').click()
  const studio = studioControls(lib.getByRole('region', { name: '批量出图计划' }))
  await studio.choose('直接使用资产卡现有提示词')
  await button('中文原文').click()
  const field = lib.getByRole('textbox', { name: '已保存的提示词', exact: true })
  const copy = button('复制已保存的提示词')
  await copy.waitFor()
  if (native) await owner.evaluate(installClipboard)
  const getCopies = target => target.evaluate(() => window.promptCopies)
  const original = await field.inputValue()
  assert.equal(original, '缺角车票')
  await copy.click()
  if (native) assert.deepEqual(await getCopies(page), [], 'The unfocused opener must never write the prompt')
  assert.deepEqual(await getCopies(owner), [['primary', original]])
  await copy.getByText('已复制', { exact: true }).waitFor()

  const edited = '票根边缘有折痕。\n\nFaint ink, worn edges.\nNegative prompt: glare'
  await field.fill(edited)
  await field.evaluate(node => node.setSelectionRange(1, 4))
  await owner.evaluate(() => { window.rejectPromptWrite = true })
  await copy.click()
  assert.deepEqual(await getCopies(owner), [['primary', original], ['fallback', edited]])
  await copy.getByText('已复制', { exact: true }).waitFor()
  assert.equal(await field.inputValue(), edited)
  assert.notEqual(await field.evaluate(node => node.selectionEnd - node.selectionStart), edited.length)

  await button('放大已保存的提示词').click()
  const expanded = owner.getByRole('dialog', { name: '放大查看已保存的提示词', exact: true })
  const fullField = expanded.getByRole('textbox')
  const fullCopy = expanded.getByRole('button', { name: '复制已保存的提示词', exact: true })
  await owner.evaluate(() => { window.rejectPromptFallback = true })
  await fullCopy.click()
  await expanded.getByRole('alert').waitFor()
  assert.equal(await fullField.evaluate(node => node.selectionEnd - node.selectionStart), edited.length)
  assert.equal((await getCopies(owner)).length, 2)
  await owner.evaluate(() => { window.rejectPromptWrite = false })
  await fullCopy.click()
  await fullCopy.getByText('已复制', { exact: true }).waitFor()
  assert.deepEqual((await getCopies(owner)).at(-1), ['primary', edited])
  await expanded.getByRole('button', { name: '收起', exact: true }).click()
  assert.equal(await field.inputValue(), edited)
  console.log('Verified full prompt copy and denied-API fallback in ' + (native ? 'a detached window.' : 'the canvas dialog.'))
}
