import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

const prompt = 'A cinematic portrait, warm light.\n  保留缩进与中文，16:9。\n\nNatural skin texture.\n'
const code = 'const name = "画布";\nconsole.log(name);\n'
const reply = '说明文字：这里可以只复制一部分。\n\n提示词：\n\n```\n' + prompt + '```\n\n```js\n' + code + '```\n\n普通行内 `reference` 保持原样。'

await withProductionFixture('tests/ux/canvas-native-assistant.fixture.tsx', 'canvas-chat-copy', async (page, { base, output }) => {
  page.setDefaultTimeout(10000)
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.setViewportSize({ width: 1100, height: 900 })
  await page.goto(base + '?receipts=1&theme=dark')
  await page.evaluate(() => nativeCanvasFixture.resize(460))
  const input = page.getByRole('textbox', { name: '画布助手输入' })
  await input.fill('帮我写一段提示词，并保留格式。')
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await page.waitForFunction(() => nativeCanvasAudit.hermesRequests.length === 1)
  await page.evaluate(text => nativeCanvasFixture.finishHermes(text), reply)
  const blocks = page.locator('.markdown-code-block')
  // Windows clipboard canonicalizes line endings to CRLF.
  const readClipboard = async () => (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n')
  await blocks.first().waitFor()
  assert.equal(await blocks.count(), 2, 'unlabelled and labelled fences both get a toolbar; inline code does not')
  for (const [index, expected] of [prompt, code].entries()) {
    await blocks.nth(index).getByRole('button', { name: '复制框内内容' }).click()
    await blocks.nth(index).getByText('已复制', { exact: true }).waitFor()
    assert.equal(await readClipboard(), expected, 'copy only this block, preserving newlines and indentation')
  }
  await page.getByRole('button', { name: '复制回复', exact: true }).last().click()
  assert.equal(await readClipboard(), reply, 'whole-reply copy stays unchanged')

  // Select via a real DOM Range, then open with an actual right mouse click in the selection.
  const selectAndOpen = async (locator, needle) => {
    await locator.scrollIntoViewIfNeeded()
    const point = await locator.evaluate((element, needle) => {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
      let node
      while ((node = walker.nextNode())) {
        const start = node.textContent.indexOf(needle)
        if (start < 0) continue
        const range = document.createRange()
        range.setStart(node, start); range.setEnd(node, start + needle.length)
        window.getSelection().removeAllRanges(); window.getSelection().addRange(range)
        const rect = range.getClientRects()[0]
        return { x: rect.left + Math.min(6, rect.width / 2), y: rect.top + rect.height / 2 }
      }
      throw new Error('Selection text missing')
    }, needle)
    await page.mouse.click(point.x, point.y, { button: 'right' })
    await page.getByRole('menu', { name: '复制选中文字' }).waitFor()
  }
  const menu = page.getByRole('menu', { name: '复制选中文字' })
  const copySelection = async (locator, text) => {
    await selectAndOpen(locator, text)
    await menu.getByRole('menuitem', { name: '复制', exact: true }).click()
    await menu.getByText('已复制', { exact: true }).waitFor()
    assert.equal(await readClipboard(), text)
    await menu.waitFor({ state: 'hidden' })
  }
  await copySelection(page.locator('.canvas-chat__body p').filter({ hasText: '说明文字' }), '只复制一部分')
  await copySelection(blocks.first().locator('pre'), '保留缩进与中文')
  await copySelection(page.locator('.canvas-assistant__user-turn').last(), '保留格式')

  await selectAndOpen(blocks.first().locator('pre'), 'cinematic portrait')
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'hidden' })
  await selectAndOpen(blocks.first().locator('pre'), 'cinematic portrait')
  await input.click()
  await menu.waitFor({ state: 'hidden' })
  await page.evaluate(() => window.getSelection().removeAllRanges())
  await blocks.first().locator('pre').click({ button: 'right' })
  assert.equal(await menu.count(), 0, 'no custom copy menu without a selection')
  await page.keyboard.press('Escape')

  // Explicit failures never claim success, and the user can retry either copy action.
  await page.evaluate(() => {
    window.originalClipboardWrite = navigator.clipboard.writeText.bind(navigator.clipboard)
    navigator.clipboard.writeText = async () => { throw new Error('Clipboard denied') }
  })
  await blocks.first().getByRole('button', { name: '复制框内内容' }).click()
  await blocks.first().getByRole('alert').waitFor()
  assert.equal(await blocks.first().getByText('已复制', { exact: true }).count(), 0)
  await selectAndOpen(blocks.first().locator('pre'), 'cinematic portrait')
  await menu.getByRole('menuitem').click()
  await menu.getByRole('alert').waitFor()
  assert.equal(await menu.getByText('已复制', { exact: true }).count(), 0)
  await page.evaluate(() => { navigator.clipboard.writeText = window.originalClipboardWrite })
  await menu.getByRole('menuitem').click()
  assert.equal(await readClipboard(), 'cinematic portrait')
  await menu.waitFor({ state: 'hidden' })

  // The native-agent path uses exactly the same production reply renderer.
  await page.getByRole('button', { name: '选择本机智能体', exact: true }).click()
  await input.fill('给我另一个提示词')
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await page.waitForFunction(() => nativeCanvasAudit.requests.length === 1)
  await page.evaluate(() => nativeCanvasFixture.emit({ type: 'content-delta', delta: '```\n正在生成' }))
  await blocks.first().getByRole('button', { name: '复制框内内容' }).click()
  assert.equal(await readClipboard(), '正在生成\n')
  await page.evaluate(text => nativeCanvasFixture.emit({ type: 'result', result: { text } }), reply)
  await blocks.first().locator('pre').getByText('A cinematic portrait', { exact: false }).waitFor()
  await blocks.first().getByRole('button', { name: '复制框内内容' }).click()
  assert.equal(await readClipboard(), prompt, 'stream completion copies the newest content')

  for (const theme of ['dark', 'light']) {
    await page.evaluate(theme => {
      document.documentElement.dataset.theme = theme
      document.documentElement.setAttribute('data-mantine-color-scheme', theme)
    }, theme)
    for (const width of [460, 320]) {
      await page.evaluate(width => nativeCanvasFixture.resize(width), width)
      await selectAndOpen(blocks.first().locator('pre'), '保留缩进与中文')
      const rect = await menu.boundingBox()
      assert.ok(rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= 1100 && rect.y + rect.height <= 900)
      assert.equal(await blocks.first().evaluate(element => element.scrollWidth <= element.clientWidth + 1), true)
      assert.equal(await blocks.first().evaluate(element => {
        const pre = element.querySelector('pre').getBoundingClientRect()
        const button = element.querySelector('button').getBoundingClientRect()
        const block = element.getBoundingClientRect()
        return button.top >= pre.bottom && button.right <= block.right && block.right - button.right <= 12
      }), true, 'copy action sits below the text at bottom right without covering it')
      await page.screenshot({ path: path.join(output, `copy-${theme}-${width}.png`) })
      await page.keyboard.press('Escape')
    }
  }
  // Restored historical replies also expose the same controls.
  await page.waitForFunction(() => (sessionStorage.getItem('receipt-conversations') || '').includes('Natural skin texture'))
  await page.reload()
  await blocks.first().getByRole('button', { name: '复制框内内容' }).click()
  assert.equal(await readClipboard(), prompt)
  console.log('PASS chat copy: Hermes/native/history, both fence formats, exact OS clipboard text, selection menu, dismissals, failures/retry, streamed updates, narrow light/dark layout')
})
