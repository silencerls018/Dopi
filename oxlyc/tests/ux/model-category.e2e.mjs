import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/model-category.fixture.tsx', 'model-category', async (page, { base, output }) => {
  await page.goto(base)
  const textGroup = page.getByRole('button', { name: '文本 100', exact: true })
  await textGroup.waitFor()
  assert.equal(await textGroup.getAttribute('aria-expanded'), 'false')
  assert.equal(await page.getByRole('button', { name: 'text-99', exact: true }).count(), 0)
  const imageGroup = page.getByRole('button', { name: '图片 2', exact: true })
  await imageGroup.click()
  await page.getByRole('button', { name: 'gpt-image-2.5-flare', exact: true }).click()
  await imageGroup.click()
  await page.getByRole('searchbox').fill('sunburst')
  await page.getByRole('button', { name: 'gpt-image-2.5-sunburst', exact: true }).click()
  await page.getByRole('button', { name: '接入并验证 2 个', exact: true }).click()
  assert.equal((await page.evaluate(() => window.selectedModels)).length, 2)
  const saved = page.getByRole('region', { name: 'saved models' })
  const savedGroup = saved.getByRole('button', { name: /图片/ })
  assert.equal(await savedGroup.getAttribute('aria-expanded'), 'false')
  await savedGroup.focus()
  await page.keyboard.press('Enter')
  assert.equal(await savedGroup.getAttribute('aria-expanded'), 'true')
  await page.screenshot({ path: path.join(output, 'categories.png'), fullPage: true })
  console.log('PASS: collapsed categories, search reveal, retained selection, keyboard expansion')
})
