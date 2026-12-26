import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/credit-refund.fixture.tsx', 'credit-refund', async (page, { base, output }) => {
  page.setDefaultTimeout(5000)
  const card = page.locator('[data-node-id="target"] .generation-node-error')
  const calls = () => page.evaluate(() => globalThis.refundFixture.calls)
  const id = '20261224093503401402429'
  const media = /\/(?:image|thumbnail)\/.*\.png$/
  for (const [scenario, width, height] of [['dark', 410, 231], ['small', 240, 120], ['en', 410, 231], ['legacy', 410, 231]]) {
    await page.route(media, route => route.fulfill({ contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '"/>' }))
    await page.goto(base + '/?' + scenario)
    const en = scenario === 'en'
    const legacy = scenario === 'legacy'
    const details = card.getByRole('button', { name: en ? 'Copy details' : '复制详情' })
    const copy = card.getByRole('button', { name: en ? 'Copy task ID' : '复制任务号' })
    await details.waitFor()
    assert.equal(await copy.count(), legacy ? 0 : 1)
    assert.doesNotMatch(await card.innerText(), /kind=|taskId=|重试|Retry|去模型接入/)
    assert.match(await card.innerText(), en ? /2 hours/ : /2 小时/)
    const geometry = await card.evaluate(el => {
      const body = el.querySelector('.generation-node-error__body')
      const rect = el.getBoundingClientRect()
      const buttons = [...el.querySelectorAll('button')].map(item => item.getBoundingClientRect())
      return { width: rect.width, height: rect.height, text: body.clientHeight, overflow: body.scrollHeight - body.clientHeight,
        inside: buttons.every(b => b.bottom <= rect.bottom && b.right <= rect.right) }
    })
    assert.ok(geometry.width === width && geometry.height === height && geometry.inside && geometry.text >= 32, JSON.stringify(geometry))
    assert.ok(geometry.overflow <= 1, JSON.stringify(geometry))
    await card.screenshot({ path: path.join(output, scenario + '.png'), animations: 'disabled' })
    if (!legacy) await copy.click()
    await details.click()
    await card.getByRole('button', { name: en ? 'Technical details' : '技术详情' }).click()
    const dialog = page.getByRole('dialog')
    const raw = await dialog.locator('pre').innerText()
    assert.match(await dialog.innerText(), en ? /credit history/ : /积分明细/)
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    assert.ok(raw.includes('taskId=' + (legacy ? 'libtv' : id)))
    assert.deepEqual(await calls(), legacy ? [raw] : [id, raw])
    if (scenario === 'dark') {
      await page.getByRole('button', { name: 'Tasks' }).click()
      const row = page.locator('.task-center-panel__row')
      assert.match(await row.innerText(), /2 小时.*再次扣费/)
      await row.getByRole('button').click()
      await page.getByText('重新生成可能再次扣费', { exact: true }).waitFor()
      await page.locator('[data-confirm-dialog-cancel]').click()
      await page.locator('[data-confirm-dialog-cancel]').waitFor({ state: 'hidden' })
      assert.deepEqual(await calls(), [id, raw])
    }
    await page.unroute(media)
  }
})
