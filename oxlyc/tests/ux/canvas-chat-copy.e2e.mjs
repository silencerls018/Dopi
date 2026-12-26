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

  // A rejected Clipboard API write should still copy verbatim on the same gesture.
  await page.evaluate(() => {
    window.originalClipboardWrite = navigator.clipboard.writeText.bind(navigator.clipboard)
    navigator.clipboard.writeText = async () => { throw new Error('Clipboard denied') }
  })
  await blocks.first().getByRole('button', { name: '复制框内内容' }).click()
  await blocks.first().getByText('已复制', { exact: true }).waitFor()
  assert.equal(await readClipboard(), prompt)

  // When both writes fail, never claim success and allow retrying either action.
  await page.evaluate(() => {
    window.originalExecCommand = document.execCommand.bind(document)
    document.execCommand = (command, ...args) => command === 'copy' ? false : window.originalExecCommand(command, ...args)
  })
  await blocks.first().getByRole('button', { name: '复制框内内容' }).click()
  await blocks.first().getByRole('alert').waitFor()
  assert.equal(await blocks.first().getByText('已复制', { exact: true }).count(), 0)
  await selectAndOpen(blocks.first().locator('pre'), 'cinematic portrait')
  await menu.getByRole('menuitem').click()
  await menu.getByRole('alert').waitFor()
  assert.equal(await menu.getByText('已复制', { exact: true }).count(), 0)
  await page.evaluate(() => {
    navigator.clipboard.writeText = window.originalClipboardWrite
    document.execCommand = window.originalExecCommand
  })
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

  const setTheme = theme => page.evaluate(theme => {
    document.documentElement.dataset.theme = theme
    document.documentElement.setAttribute('data-mantine-color-scheme', theme)
  }, theme)
  for (const theme of ['dark', 'light']) {
    await setTheme(theme)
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
  await page.waitForFunction(reply => {
    const saved = JSON.parse(sessionStorage.getItem('receipt-conversations') || 'null')
    const threads = saved?.roles['canvas-native-codex:canvas-one']?.generation.threads || []
    return threads.some(thread => thread.messages.some(message => message.role === 'assistant' && message.content === reply))
  }, reply)
  await page.reload()
  await blocks.first().getByRole('button', { name: '复制框内内容' }).click()
  assert.equal(await readClipboard(), prompt)

  // The model switch still works on a desktop that provides the official webapp.
  await page.getByRole('button', { name: '选择本机智能体', exact: true }).click()
  await page.getByRole('dialog', { name: '选择本机智能体' }).getByRole('button', { name: '豆包', exact: true }).click()
  await page.locator('.canvas-assistant__current-agent').getByText('豆包', { exact: true }).waitFor()
  await page.evaluate(() => {
    window.oxlycDesktop.agentRuntime = { openWebapp: async () => ({ ok: true }) }
    nativeCanvasFixture.resize(360)
  })
  await page.getByRole('button', { name: 'Hermes 模式' }).click()
  await page.getByRole('combobox', { name: 'Hermes 对话模型' }).waitFor()
  assert.equal(await page.getByRole('button', { name: /Hermes.*官方页面/ }).count(), 0)

  const sendHermes = async (request, text) => {
    const before = await page.evaluate(() => nativeCanvasAudit.hermesRequests.length)
    await input.fill(request)
    await page.getByRole('button', { name: '发送', exact: true }).click()
    await page.waitForFunction(count => nativeCanvasAudit.hermesRequests.length > count, before)
    await page.evaluate(result => nativeCanvasFixture.finishHermes(result), text)
  }
  const copyPrompt = async (block, expected) => {
    await block.getByRole('button', { name: '复制提示词', exact: true }).click()
    await block.getByText('已复制', { exact: true }).waitFor()
    assert.equal(await readClipboard(), expected, 'copy just one prompt without its title, fences, trailing newline or comments')
    assert.equal(await block.locator('pre').evaluate(el => el.scrollWidth <= el.clientWidth + 1), true)
  }
  const heading = 'PROMPT 06 — Sena Rho, Close-Up'
  const portrait = 'An authentic cinematic movie still of Sena Rho, a young crystal forager with shaved-side silver hair and luminous lime eyes, dramatic close-up portrait shot, natural skin texture, subtle organic film grain --ar 16:9 --hd'
  const note = '特写用了 16:9，要竖幅的话说一声。'
  const legacy = heading + '\n' + portrait + '\n\n' + note
  await sendHermes('你写个人物特写的，我看看出图是不是真人', legacy)
  const oldMessage = page.locator('.canvas-chat__message').filter({ hasText: heading })
  await oldMessage.getByText(note, { exact: true }).waitFor()
  const oldBlock = oldMessage.locator('.markdown-code-block')
  await oldBlock.getByText('复制提示词', { exact: true }).waitFor()
  await oldMessage.scrollIntoViewIfNeeded()
  for (const theme of ['dark', 'light']) {
    await setTheme(theme)
    await page.locator('.canvas-assistant').screenshot({ path: path.join(output, `copy-legacy-prompt-${theme}.png`) })
    assert.ok(await oldBlock.evaluate(block => {
      const button = block.querySelector('button').getBoundingClientRect()
      const text = block.querySelector('pre').getBoundingClientRect()
      return button.top >= text.bottom && button.right <= block.getBoundingClientRect().right
    }), 'narrow prompt toolbar stays inside the block and below the prompt')
  }
  await copyPrompt(oldBlock, portrait)
  await oldMessage.getByRole('button', { name: '复制回复', exact: true }).click()
  assert.equal(await readClipboard(), legacy, 'rendering an old prompt does not rewrite the entire reply')

  const versions = ['雨后街灯，镜头缓慢向前。\n  保持同一侧光。', 'A quiet city in blue hour. --ar 9:16']
  const prompts = versions.map((body, index) => '方案 ' + (index + 1) + '\n\n```prompt\n' + body + '\n```').join('\n\n')
  await sendHermes('再写两个方案', prompts)
  const alternatives = page.locator('.canvas-chat__message').filter({ hasText: '方案 1' })
  await alternatives.getByText('方案 2', { exact: true }).waitFor()
  for (const [i, expected] of versions.entries()) await copyPrompt(alternatives.locator('.markdown-code-block').nth(i), expected)
  await alternatives.getByRole('button', { name: '复制回复', exact: true }).click()
  assert.equal(await readClipboard(), prompts)
  await page.waitForFunction(text => {
    const saved = JSON.parse(sessionStorage.getItem('receipt-conversations') || 'null')
    return saved?.roles['canvas-assistant']?.generation.threads.some(thread => thread.messages.some(message => message.content === text))
  }, prompts)
  await page.reload()
  await copyPrompt(oldBlock, portrait)
  console.log('PASS chat copy: Hermes/Doubao switching, native/history, legacy and fenced prompts, exact clipboard text, selection, failures/retry, streamed updates, narrow light/dark layout')
})
