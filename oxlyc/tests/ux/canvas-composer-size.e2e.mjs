/* global document, Element, nativeCanvasFixture, nativeCanvasAudit */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-native-assistant.fixture.tsx', 'canvas-composer-size', async (page, { base, output }) => {
  await page.goto(`${base}?theme=dark`)
  const input = page.getByRole('textbox', { name: '画布助手输入' })
  await input.waitFor()
  const messages = page.locator('.canvas-assistant__messages')
  const mark = messages.locator('.canvas-assistant__idle-mark')
  await messages.getByText('Hermes 保存的原对话', { exact: true }).waitFor()
  assert.equal(await mark.count(), 0)
  await page.getByRole('button', { name: '新对话', exact: true }).click()
  const measure = () => input.evaluate(el => ({ width: el.clientWidth, height: el.getBoundingClientRect().height,
    scrollHeight: el.scrollHeight, conversation: document.querySelector('.canvas-assistant__conversation').getBoundingClientRect().height }))
  const evidence = []
  const cdp = await page.context().newCDPSession(page)
  for (const mode of ['Hermes', 'native']) {
    if (mode === 'native') await page.getByRole('button', { name: '选择本机智能体', exact: true }).click()
    await mark.waitFor()
    assert.equal(await messages.locator('h3, p, button').count(), 0, mode + ' should open without canned suggestions')
    for (const width of [340, 480, 280]) {
      await page.evaluate(width => nativeCanvasFixture.resize(width), width)
      await page.waitForTimeout(600) // The production sidebar uses a width spring.
      const empty = await measure()
      await input.focus()
      // Count the component's synchronous content measurements at a stable width.
      await input.evaluate(el => {
        const read = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollHeight').get
        el.heightReads = 0
        Object.defineProperty(el, 'scrollHeight', { configurable: true, get() {
          if (el.style.height === '0px') el.heightReads++
          return read.call(el)
        } })
      })
      await page.keyboard.insertText('弟弟')
      const reads = await input.evaluate(el => {
        delete el.scrollHeight
        const count = el.heightReads
        delete el.heightReads
        return count
      })
      assert.equal(await input.inputValue(), '弟弟')
      assert.equal(await messages.locator('.canvas-assistant__suggestions').count(), 0)
      assert.equal(reads, 1, mode + ' should measure only once per controlled input change')
      const typed = await measure()
      evidence.push({ mode, width, empty, typed, reads })
      assert(Math.abs(empty.height - typed.height) <= 1, `${mode} ${width}: first input changed height ${empty.height} -> ${typed.height}`)
      assert(Math.abs(empty.conversation - typed.conversation) <= 1, 'a single line must not move the conversation')
      await input.fill(Array.from({ length: 24 }, (_, i) => `第 ${i + 1} 行内容`).join('\n'))
      const long = await measure()
      assert(long.height > typed.height && long.height <= 160, 'multiline input must grow only to the cap')
      assert(long.scrollHeight > long.height, 'long input must scroll within its cap')
      await input.fill('')
      assert(Math.abs((await measure()).height - empty.height) <= 1, 'clearing text restores the empty height')
    }
    // Reproduce the collapsed-to-expanded spring: the textarea mounts at a narrow width.
    await page.getByRole('button', { name: '收起助手', exact: true }).click()
    await page.waitForTimeout(700)
    await page.getByRole('button', { name: /Dopi AI/ }).click()
    await input.waitFor()
    await page.waitForTimeout(700)
    const reopened = await measure()
    await page.screenshot({ path: path.join(output, `${mode}-empty.png`) })
    await input.fill('弟弟')
    const typed = await measure()
    evidence.push({ mode, reopened, typed })
    await page.screenshot({ path: path.join(output, `${mode}-typed.png`) })
    assert(Math.abs(reopened.height - typed.height) <= 1, `${mode}: reopening left a stale height ${reopened.height} -> ${typed.height}`)
    await input.fill('')
    for (const text of ['h', 'hua', 'huabu']) {
      await cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
    }
    await cdp.send('Input.insertText', { text: '画布' })
    assert.equal(await input.inputValue(), '画布')
    await input.press('Shift+Enter')
    assert.equal(await input.inputValue(), '画布\n')
    await input.press('ControlOrMeta+z')
    assert.equal(await input.inputValue(), '画布')
    assert.equal(await page.evaluate(() => nativeCanvasAudit.requests.length + nativeCanvasAudit.hermesRequests.length), 0)
    await input.fill('')
  }
  await cdp.detach()
  fs.writeFileSync(path.join(output, 'measurements.json'), JSON.stringify(evidence, null, 2))
  console.log('PASS composer sizing in both modes: single measurement, width changes, capped text, reopening, IME, newline and undo')
})
