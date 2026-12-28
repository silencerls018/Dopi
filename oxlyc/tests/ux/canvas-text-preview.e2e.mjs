import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-text-preview.fixture.tsx', 'canvas-text-preview', async (page, { base }) => {
  await page.goto(base)
  const plain = page.locator('#plain [data-text-preview="plain"]')
  await plain.waitFor()
  assert.equal(await page.locator('[data-text-preview="plain"]').count(), 120)
  assert.equal(await page.locator('.ProseMirror').count(), 2)
  assert.deepEqual(await plain.locator('p').allTextContents(), ['  <b>literal</b>  ', '', 'last'])
  assert.equal(await plain.locator('b').count(), 0)
  assert.equal(await page.locator('#rich .ProseMirror strong').textContent(), 'Formatted')
  assert.equal(await page.locator('#section .ProseMirror').count(), 1)
  assert.equal((await page.evaluate(() => window.readDocument())).persistRevision, 0)
  const dense = enabled => page.locator('.generation-canvas-v2__stage').evaluate((el, enabled) => {
    el.toggleAttribute('data-dense-overview', enabled)
    el.style.transformOrigin = 'top left'
    el.style.transform = enabled ? 'scale(0.2)' : ''
    el.style.gridTemplateColumns = enabled ? 'repeat(12,320px)' : 'repeat(3, 1fr)'
  }, enabled)
  await dense(true)
  const details = await page.evaluate(() => {
    const nodes = [...document.querySelectorAll('.generation-canvas-v2-node *')]
    return {
      elements: nodes.length,
      perNote: document.querySelector('#item1').querySelectorAll('*').length,
      filtered: nodes.filter(el => getComputedStyle(el).backdropFilter !== 'none').length,
      shadow: getComputedStyle(document.querySelector('#item1 .canvas-text-document')).boxShadow,
    }
  })
  assert.equal(details.filtered, 0)
  assert.equal(details.shadow, 'none')
  console.log('20% overview:', details)
  await page.evaluate(() => window.updateContent())
  assert.equal(await page.locator('#item0 [data-text-preview]').textContent(), 'Updated')
  const long = page.locator('#item1 section')
  await long.hover()
  await page.mouse.wheel(0, 120)
  await page.waitForFunction(() => document.querySelector('#item1 section').scrollTop > 0)
  const top = await long.evaluate(el => el.scrollTop)
  await dense(false)
  assert.equal(await long.evaluate(el => el.scrollTop), top)
  assert.notEqual(await long.evaluate(el => getComputedStyle(el.parentElement).boxShadow), 'none')
  assert.equal(await long.locator('p').count(), 40)

  const preview = page.locator('#plain section')
  await preview.hover()
  assert.equal(await preview.evaluate(el => getComputedStyle(el, '::before').content), JSON.stringify(await preview.getAttribute('aria-label')))
  await preview.dispatchEvent('wheel', { ctrlKey: true, deltaY: -100 })
  await page.waitForFunction(() => document.querySelector('#plain section').style.getPropertyValue('--workbench-editor-font-scale') === '1.1')
  const editor = page.locator('[role="dialog"] .ProseMirror[contenteditable="true"]')
  const open = async () => {
    await preview.dblclick()
    await editor.waitFor()
    await page.waitForFunction(() => document.activeElement.matches('[role="dialog"] .ProseMirror'))
    const toolbar = page.locator('[role="dialog"] [role="toolbar"]')
    await toolbar.waitFor()
    const rect = await toolbar.boundingBox()
    assert.ok(rect.y >= 0 && rect.x >= 0, 'Formatting toolbar is offscreen: ' + JSON.stringify(rect))
  }
  const previous = (await page.evaluate(() => window.readDocument())).persistRevision
  await open()
  assert.equal(await editor.evaluate(el => getComputedStyle(el).fontSize), '17.6px')
  await page.keyboard.press('Control+End')
  await page.locator('[role="toolbar"] button').first().click()
  await page.keyboard.type('added')
  assert.equal(await editor.locator('strong').textContent(), 'added')
  await page.keyboard.press('Escape')
  await preview.waitFor()
  const updated = await page.evaluate(() => window.readDocument())
  assert.ok(updated.persistRevision > previous, 'Escape must persist the edited text')
  assert.equal(updated.contentJson.content.at(-1).content.at(-1).text, 'added')
  await open()
  assert.equal(await editor.locator('strong').textContent(), 'added')
  await page.keyboard.press('Control+a')
  await page.waitForFunction(() => window.readDocument().meta.textGenSelection?.includes('added'))
  await page.keyboard.press('Escape')
  await preview.waitFor()
  await page.evaluate(() => window.rewriteSelection())
  await page.waitForFunction(() => window.readDocument().meta.textPendingSelectionApply === null)
  assert.equal(await preview.locator('.ProseMirror').textContent(), 'Rewritten')
  assert.equal(await page.locator('.ProseMirror').count(), 3)
  console.log('PASS: 120 static previews, rich formatting, prompt sections, externally updated text, scaling, editing, persistence and selection rewrite')
})
