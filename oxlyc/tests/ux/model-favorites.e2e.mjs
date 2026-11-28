import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/model-favorites.fixture.tsx', 'model-favorites', async (page, { base, output }) => {
  await page.goto(base)
  const node = (kind, index = 0) => page.locator(`section[data-kind="${kind}"][data-index="${index}"]`)
  const open = async (kind, index = 0) => {
    await node(kind, index).getByRole('button', { name: '模型', exact: true }).click()
    await page.getByRole('option').first().waitFor()
  }
  const close = () => page.getByRole('button', { name: 'Outside', exact: true }).click()
  const firstLabel = () => page.getByRole('option').first().locator('span').filter({ hasText: /Model/ }).last().textContent()
  for (const kind of ['image', 'video', 'audio']) {
    await open(kind)
    const star = page.getByRole('button', { name: `收藏 ${kind} Model 31`, exact: true })
    assert.equal(await star.getAttribute('aria-pressed'), 'false')
    await star.click()
    const favorite = page.getByRole('button', { name: `取消收藏 ${kind} Model 31`, exact: true })
    assert.equal(await favorite.getAttribute('aria-pressed'), 'true')
    assert.equal(await page.getByRole('option').count(), 32, 'Starring keeps the menu open')
    assert.equal(await firstLabel(), `${kind} Model 31`, 'Favorite moves ahead of unstarred models')
    assert.equal(await node(kind).locator('output').textContent(), `${kind}-0:0`, 'Starring never writes the selected model')
    assert.equal(await favorite.locator('svg').getAttribute('fill'), 'currentColor')
    assert.equal(await favorite.evaluate(element => element.style.color), 'var(--oxlyc-favorite)')
    // Search stays usable after the list changes and exposes the same favorite state.
    await page.getByRole('textbox', { name: '搜索', exact: true }).fill('Model 31')
    assert.equal(await page.getByRole('option').count(), 1)
    await page.getByRole('textbox', { name: '搜索', exact: true }).fill('')
    await close()
  }
  await open('image', 1)
  assert.equal(await firstLabel(), 'image Model 31', 'Other nodes immediately share favorites')
  await close()
  await page.reload()
  for (const kind of ['image', 'video', 'audio']) {
    await open(kind)
    assert.equal(await firstLabel(), `${kind} Model 31`, 'Favorites survive reload')
    await close()
  }
  await page.getByRole('button', { name: '深色主题', exact: true }).click()
  await open('image')
  await page.screenshot({ path: path.join(output, 'favorites-dark.png') })
  const star = page.getByRole('button', { name: '取消收藏 image Model 31', exact: true })
  await star.focus()
  await star.press('Enter')
  assert.equal(await firstLabel(), 'image Model 0', 'Keyboard unstar restores original order')
  assert.equal(await node('image').locator('output').textContent(), 'image-0:0')
  assert.equal(await page.getByRole('option').count(), 32)
  await page.getByRole('button', { name: '收藏 image Model 31', exact: true }).click()
  await page.evaluate(() => document.documentElement.setAttribute('data-mantine-color-scheme', 'light'))
  await page.screenshot({ path: path.join(output, 'favorites-light.png') })
  await page.getByRole('option').first().click()
  assert.equal(await node('image').locator('output').textContent(), 'image-31:1', 'Clicking the label still selects the model')
  assert.equal(await page.getByRole('option').count(), 0)
  console.log('PASS: image/video/audio favorites, reordering, shared nodes, persistence, search, keyboard and selection')
})
