// node tests/ux/canvas-pet-resize.e2e.mjs
/* global document, requestAnimationFrame, window */
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

const near = (actual, expected, label) =>
  assert.ok(Math.abs(actual - expected) <= 2, label + ' expected ' + expected + ', got ' + actual)

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-pet-resize', async (page, { base, output }) => {
  page.setDefaultTimeout(10000)
  const viewport = { width: 1360, height: 940 }
  await page.setViewportSize(viewport)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => localStorage.setItem('oxlyc.canvas-pet.v1', 'true'))
  await page.goto(base + '?persistChat=1')
  const pet = page.locator('[data-canvas-pet]')
  const chat = page.locator('[data-pet-chat]')
  const input = chat.getByRole('textbox', { name: '画布助手输入' })
  const button = name => chat.getByRole('button', { name, exact: true })
  const grip = edge => chat.locator('[data-pet-resize="' + edge + '"]')
  const stage = page.locator('.workbench-generation__canvas')
  const messages = chat.locator('.canvas-assistant__messages')
  const draft = '保留这段草稿，下一镜用低机位仰拍。'
  const capture = name => chat.screenshot({ path: path.join(output, name + '.png'), animations: 'disabled' })
  const box = async () => {
    await page.evaluate(async () => {
      // Allow the resize observer, layout update and paint to complete.
      for (let i = 0; i < 3; i++) await new Promise(resolve => requestAnimationFrame(resolve))
    })
    return chat.boundingBox()
  }
  const fits = async () => {
    const panel = await box()
    const canvas = await stage.boundingBox()
    assert.ok(
      panel.x >= canvas.x && panel.y >= canvas.y &&
        panel.x + panel.width <= canvas.x + canvas.width + 1 && panel.y + panel.height <= canvas.y + canvas.height + 1,
      JSON.stringify({ canvas, panel })
    )
    for (const control of [input, button('发送'), button('收起助手')]) {
      const reachable = await control.evaluate(el => {
        const r = el.getBoundingClientRect()
        const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
        return r.width > 0 && r.height > 0 && el.contains(hit)
      })
      assert.ok(reachable, 'Control is clipped or covered: ' + control)
    }
    return panel
  }
  const drag = async (handle, dx, dy) => {
    const r = await handle.boundingBox()
    assert.ok(r && r.width && r.height, 'Missing drag handle ' + handle)
    const x = r.x + r.width / 2, y = r.y + r.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx, y + dy, { steps: 6 })
    await page.mouse.up()
    return box()
  }
  const exchange = async (text, answer, count) => {
    await input.fill(text)
    await button('发送').click()
    await page.waitForFunction(n => window.petTest.requests.length === n, count)
    await input.focus()
    await page.evaluate(reply => window.petTest.finish(reply), answer)
    await button('停止回复').waitFor({ state: 'hidden' })
    await chat.getByText(answer.split('\n').at(-1), { exact: true }).waitFor()
    return fits()
  }

  await page.locator('[data-viewport-ready="true"]').waitFor()
  await page.waitForFunction(() => window.petTest.snapshot().nodes.every(n => n.meta.imageWidth && n.meta.imageHeight))
  await pet.dblclick()
  await input.waitFor()
  await page.evaluate(() => document.fonts.ready)
  const empty = await fits()
  await grip('se').press('ArrowDown')
  near((await fits()).height, empty.height + 10, 'Small height change in an empty window')
  await grip('se').press('Enter')
  near((await fits()).height, empty.height, 'Restore automatic height with Enter')
  const wider = await drag(grip('w'), -40, 0)
  near(wider.width, empty.width + 40, 'Width change before sending')
  const short = await exchange('用一句话描写清晨。', '晨光洒落在车站的长椅上。', 1)
  near(short.width, wider.width, 'Preserve chosen width while growing vertically')
  assert.ok(short.height > empty.height, 'The first message should open space for the conversation')
  await grip('se').dblclick()
  await capture('short')
  const answer = Array.from({ length: 32 }, (_, i) =>
    '镜头 ' + (i + 1) + '　晨光穿过候车室的玻璃，照亮窗边的行李。').concat('远景，列车沿山谷缓缓驶离。').join('\n\n')
  const tall = await exchange('请展开写成一组镜头。', answer, 2)
  assert.ok(tall.height > short.height + 30, 'A long answer should grow a short conversation')
  assert.ok(await messages.evaluate(el => el.scrollHeight > el.clientHeight && el.scrollWidth <= el.clientWidth + 1))
  await capture('long')
  console.log('PASS empty, short and long answers fit automatically with a scrollable conversation')

  const before = await page.evaluate(() => window.petTest.snapshot())
  const bounds = await stage.boundingBox()
  const left = bounds.x + 200, top = bounds.y + 122
  const moved = await drag(chat.locator('.pet-dialog__surface .pet-dialog__title strong'), left - tall.x, top - tall.y)
  near(moved.x, left, 'Title horizontal movement')
  near(moved.y, top, 'Title vertical movement')
  await input.fill(draft)
  const initial = await box()
  const fixed = await drag(grip('se'), 120, -90)
  near(fixed.width, initial.width + 120, 'Corner width')
  near(fixed.height, initial.height - 90, 'Corner height')
  near(fixed.x, initial.x, 'Corner left anchor')
  near(fixed.y, initial.y, 'Corner top anchor')
  for (const edge of ['n', 's', 'w', 'e', 'nw', 'ne', 'sw', 'se']) {
    const dx = edge.includes('e') ? 16 : edge.includes('w') ? -16 : 0
    const dy = edge.includes('s') ? 10 : edge.includes('n') ? -10 : 0
    const start = await box()
    const end = await drag(grip(edge), dx, dy)
    near(end.x, start.x + Math.min(dx, 0), edge + ' left')
    near(end.y, start.y + Math.min(dy, 0), edge + ' top')
    near(end.width, start.width + Math.abs(dx), edge + ' width')
    near(end.height, start.height + Math.abs(dy), edge + ' height')
  }
  const manual = await fits()
  assert.equal(await input.inputValue(), draft)
  assert.deepEqual(await page.evaluate(() => window.petTest.snapshot()), before, 'Resizing must not pan or edit the canvas')
  await capture('manual')
  console.log('PASS title dragging, all eight resize directions, fixed opposite edges and intact draft and canvas')

  await page.setViewportSize({ width: 452, height: 396 })
  const small = await fits()
  assert.ok(small.width < manual.width && small.height < manual.height, 'Shrink to fit the smaller canvas')
  await capture('small')
  await page.setViewportSize(viewport)
  const restored = await fits()
  near(restored.width, manual.width, 'Recover preferred width')
  near(restored.height, manual.height, 'Recover preferred height')
  await button('收起助手').click()
  await chat.waitFor({ state: 'hidden' })
  await pet.dblclick()
  await input.waitFor()
  const reopened = await fits()
  near(reopened.width, manual.width, 'Reopened width')
  near(reopened.height, manual.height, 'Reopened height')
  assert.equal(await input.inputValue(), draft)
  await grip('se').dblclick()
  const auto = await fits()
  assert.ok(auto.width < manual.width - 30 && auto.height > manual.height + 10, 'Double-click returns to automatic dimensions')
  await exchange(draft, '已记录低机位要求。', 3)
  await drag(grip('se'), -700, -800)
  await input.fill(draft.repeat(12))
  await fits()
  await capture('minimum')
  await drag(grip('se'), 108, 60)
  const beforeAttachment = await fits()
  await capture('multiline')
  await chat.getByLabel('添加聊天文件').setInputFiles({ name: '镜头.txt', mimeType: 'text/plain', buffer: Buffer.from('远景，列车驶来。') })
  const attachment = chat.locator('.canvas-assistant__attachments')
  await attachment.waitFor()
  await chat.locator('.canvas-assistant__action-row').waitFor()
  await drag(grip('se'), -300, -300)
  await capture('attached')
  const expanded = await fits()
  assert.ok(expanded.height > beforeAttachment.height)
  assert.ok((await attachment.boundingBox()).height >= 30, 'Attachment stays visible at minimum size')
  await attachment.getByRole('button').click()
  await attachment.waitFor({ state: 'detached' })
  near((await fits()).height, beforeAttachment.height, 'Removing a file restores the preferred height')
  await grip('se').press('Enter')
  assert.equal(await input.inputValue(), draft.repeat(12))
  await input.clear()
  assert.deepEqual(await page.evaluate(() => [window.petTest.requests.length, window.petTest.cancelled, window.petTest.generated]), [3, 0, 0])
  console.log('PASS small viewport, reopen, keyboard and double-click reset, long drafts and temporary space for attachments')
}, { deviceScaleFactor: 2 })
