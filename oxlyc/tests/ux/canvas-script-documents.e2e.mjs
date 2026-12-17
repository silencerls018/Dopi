// node tests/ux/canvas-script-documents.e2e.mjs
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-script-documents', async (page, { base, output }) => {
  await page.addInitScript(() => localStorage.setItem('oxlyc.canvas-pet.v1', 'false'))
  await page.goto(base)
  await page.locator('[data-viewport-ready="true"]').waitFor()
  await page.evaluate(() => {
    window.petTest.restoreArt({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
    const originals = new Map()
    const fallback = window.fetch
    window.oxlycDesktop.assets.importFile = async ({ projectId, fileName, bytes }) => {
      const url = 'oxlyc-local://asset/' + projectId + '/.oxlyc/media/' + originals.size + '.txt'
      originals.set(url, bytes)
      return { name: fileName, data: { url } }
    }
    window.fetch = async (url, ...args) => originals.has(url)
      ? new Response(originals.get(url), { status: window.missingDocument ? 404 : 200 }) : fallback(url, ...args)
  })
  const stage = page.locator('.generation-canvas-v2__stage')
  await stage.evaluate(element => {
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File(['《潮汐邮局》\n编剧 橙子\n1-1 海滩 日 外\n拾到黄铜钥匙\n1-2 邮局 夜 内\n锁眼和黄铜钥匙\n<script>throw Error("markup")</script>'], '剧本终稿.txt'))
    const rect = element.getBoundingClientRect()
    element.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true,
      clientX: rect.left + 260, clientY: rect.top + 235 }))
  })
  const icon = page.locator('.script-document')
  const reader = page.locator('[data-script-reader]')
  await icon.waitFor()
  assert.equal(await icon.locator('[data-script-icon] text').textContent(), 'TXT')
  assert.equal(await icon.locator('strong').textContent(), '潮汐邮局')
  const snapshot = () => page.evaluate(() => window.petTest.snapshot())
  const before = await snapshot()
  assert.equal(before.nodes.length, 1)
  assert.equal(JSON.stringify(before).includes('黄铜钥匙'), false)
  assert.equal(await page.locator('[data-canvas-pet]').count(), 0)
  await page.screenshot({ path: path.join(output, 'icon.png') })
  await icon.dblclick()
  await reader.locator('article').waitFor()
  assert.equal(await reader.locator('option').count(), 2)
  await page.keyboard.press('Control+f')
  await page.keyboard.type('test')
  assert.equal(await reader.locator('input[type=search]').inputValue(), 'test')
  await reader.locator('input[type=search]').fill('黄铜钥匙')
  await page.keyboard.press('Enter')
  assert.equal(await reader.locator('select').inputValue(), '1')
  assert.equal(await reader.locator('mark').textContent(), '黄铜钥匙')
  assert.equal(await reader.locator('article script').count(), 0)
  await reader.getByRole('button', { name: '放大字号' }).click()
  assert.equal(await reader.locator('article').evaluate(element => element.style.fontSize), '19px')
  await page.screenshot({ path: path.join(output, 'reader.png') })
  await reader.locator('input[type=search]').focus()
  await page.keyboard.press('Escape')
  await reader.waitFor({ state: 'detached' })
  assert.deepEqual((await snapshot()).canvasOffset, before.canvasOffset)
  assert.deepEqual((await snapshot()).nodes, before.nodes)
  await page.evaluate(() => { window.missingDocument = true })
  await icon.focus()
  await page.keyboard.press('Enter')
  const retry = reader.getByRole('button', { name: '重新读取' })
  await retry.waitFor()
  await page.evaluate(() => { window.missingDocument = false })
  await retry.click()
  await reader.locator('article').waitFor()
  await page.keyboard.press('Escape')
  await icon.click({ button: 'right' })
  await page.getByRole('menuitem', { name: '交给画布助手' }).click()
  await page.locator('[data-canvas-chat-drop="assistant"]').getByText('剧本终稿.txt', { exact: true }).first().waitFor()
  await page.screenshot({ path: path.join(output, 'assistant.png') })
  assert.equal(await page.evaluate(() => window.petTest.requests.length), 0)
  await stage.click({ button: 'right', position: { x: 475, y: 212 } })
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('menuitem', { name: '导入文档' }).click(),
  ])
  assert.ok((await chooser.element().getAttribute('accept')).includes('.pdf'))
  await chooser.setFiles({ name: '海上来信.txt', mimeType: 'text/plain', buffer: Buffer.from('来信人已出发。') })
  await page.locator('.script-document strong', { hasText: '海上来信' }).waitFor()
  assert.equal((await snapshot()).nodes.length, 2)
})
