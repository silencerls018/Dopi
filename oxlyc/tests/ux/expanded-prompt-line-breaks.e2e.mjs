/* global window, DataTransfer, ClipboardEvent */
import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

const lines = ['摄影：', '【影调参考/摄影制式/摄影风格】', '写实太空科幻。', '', '美术资产：', '独臂机甲。']

await withProductionFixture('tests/ux/inline-node-composer.fixture.tsx', 'expanded-prompt-line-breaks', async (page, { base }) => {
  await page.setViewportSize({ width: 1560, height: 980 })
  const node = page.locator('[data-node-id="node-0"]')
  const inline = node.locator('.ProseMirror')
  const expanded = page.locator('[data-expanded-node-prompt] .ProseMirror')
  const savedPrompt = () => page.evaluate(() => window.inlineTest.canvas.getState().nodes[0].prompt)
  const openNode = async () => {
    await page.goto(base)
    await node.locator('[data-inline-composer]').waitFor()
    await page.evaluate(() => window.inlineTest.canvas.getState().selectNode('node-0'))
    await inline.click()
  }
  const expand = async expected => {
    assert.equal(await savedPrompt(), expected.join('\n'))
    await node.locator('[data-inline-expand]').click()
    await expanded.waitFor()
    assert.deepEqual(await expanded.locator('p').allTextContents(), expected)
  }

  // Web pages and code blocks can put an entire prompt in a single paragraph with <br> nodes.
  for (const html of ['<p>' + lines.join('<br>') + '</p>', '<pre><code>' + lines.join('\n') + '</code></pre>', '']) {
    await openNode()
    await inline.evaluate((element, { html, lines }) => {
      const data = new DataTransfer()
      data.setData('text/plain', lines.join('\r\n'))
      if (html) data.setData('text/html', html)
      element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    }, { html, lines })
    await expand(lines)
  }

  await openNode()
  await page.keyboard.insertText('摄影：')
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.insertText('美术资产：')
  const initial = ['摄影：', '', '美术资产：']
  await expand(initial)
  await expanded.click()
  await page.keyboard.press('Control+End')
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.insertText('独臂机甲。')
  await page.keyboard.press('Escape')
  await expanded.waitFor({ state: 'detached' })
  const edited = [...initial, '独臂机甲。']
  assert.deepEqual(await inline.locator('p').allTextContents(), edited)
  await expand(edited)

  // Right-click paste uses plain text, including literal angle brackets. Keep the system clipboard untouched.
  await openNode()
  const literal = [...lines, '<镜头> <b>保留原文</b>']
  await page.evaluate(text => {
    Object.defineProperty(navigator, 'clipboard', { value: { readText: async () => text } })
  }, literal.join('\r\n'))
  await inline.click({ button: 'right' })
  await page.getByRole('menuitem', { name: '粘贴', exact: true }).click()
  await expand(literal)
})
