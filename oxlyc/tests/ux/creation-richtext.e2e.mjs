import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/creation-richtext.fixture.tsx', 'creation-richtext', async (page, { base, output }) => {
  await page.goto(base)
  const editor = page.locator('.ProseMirror')
  await editor.waitFor()
  const initial = await page.evaluate(() => window.richtextTest.initial)
  const snapshot = () => page.evaluate(() => window.richtextTest.snapshot())
  for (const view of ['第一场', '第二场', '全文', '第一场']) {
    await page.getByRole('button', { name: view, exact: true }).click()
    await page.waitForTimeout(120)
    assert.deepEqual((await snapshot()).document, initial, `${view}: opening a view must not rewrite the document`)
    assert.equal((await snapshot()).writes, 0)
  }
  assert.equal(await editor.locator('p').filter({ hasText: '旁白（OV）：奋勇抗敌，浴血奋战——' }).count(), 1)
  assert.equal(await editor.locator('strong').innerText(), '旁白')
  assert.equal(await editor.getByText('保留其它场次', { exact: true }).count(), 0)
  const heading = await editor.locator('h3').innerText()
  await editor.click()
  await page.keyboard.press('Control+End')
  await page.keyboard.type('新增内容')
  await page.waitForTimeout(200)
  const edited = await snapshot()
  assert.ok(edited.writes > 0)
  assert.deepEqual(edited.document.contentJson.content.slice(-2), initial.contentJson.content.slice(-2))
  await page.getByRole('button', { name: '全文', exact: true }).click()
  await page.waitForTimeout(150)
  assert.equal(await editor.locator('strong').innerText(), '旁白')
  assert.equal(await editor.locator('em').innerText(), '保留其它场次')
  assert.equal(await editor.locator('h3').first().innerText(), heading)
  assert.match(await editor.innerText(), /新增内容/)
  assert.equal((await snapshot()).writes, edited.writes)
  // Rehydrate the actual JSON persistence shape and revisit the scene.
  await page.evaluate(() => window.richtextTest.store.getState().setWorkbenchDocument(JSON.parse(JSON.stringify(window.richtextTest.snapshot().document))))
  await page.getByRole('button', { name: '第一场', exact: true }).click()
  await page.waitForTimeout(150)
  assert.equal(await editor.locator('strong').innerText(), '旁白')
  assert.match(await editor.innerText(), /旁白（OV）：奋勇抗敌，浴血奋战——/)
  // Approved AI write tools still persist real changes after display-only updates stop emitting edits.
  await page.evaluate(() => window.richtextTest.store.getState().creationDocumentTools.appendToEnd('**新旁白**（OV）：保留同段。'))
  await page.waitForTimeout(150)
  assert.equal(await editor.locator('p').filter({ hasText: '新旁白（OV）：保留同段。' }).count(), 1)
  assert.match(JSON.stringify((await snapshot()).document), /新旁白/)
  assert.deepEqual((await snapshot()).document.contentJson.content.slice(-2), initial.contentJson.content.slice(-2))
  await page.screenshot({ path: path.join(output, 'preserved-formatting.png') })
  console.log('PASS: scene navigation is read-only; editing and JSON reload preserve inline marks and other scenes')
})
