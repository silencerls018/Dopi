/* global document, window */
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/doubao-media-picker.fixture.tsx', 'doubao-media-picker', async (page, { base, output }) => {
  page.setDefaultTimeout(6000)
  for (const [kind, index, id, name] of [
    ['image', 0, 'seedream-5.5', /Seedream 5\.5/],
    ['video', 1, 'seedance-2.0-fast', /Seedance 2\.0 Fast/],
  ]) {
    await page.goto(`${base}/?kind=${kind}`)
    const panel = page.locator('[data-node-id="target"] [data-inline-composer]')
    const picker = panel.getByRole('button', { name: '模型', exact: true })
    const other = page.getByRole('option', { name: `Other ${kind}` })
    const doubao = page.getByRole('option', { name })
    const connect = page.getByRole('button', { name: /连接豆包/ })
    const snapshot = () => page.evaluate(() => window.doubaoPicker.snapshot())
    const toggle = async checked => {
      const control = page.locator('[data-native-media="doubao"] input').nth(index)
      await page.locator(`label[for="${await control.getAttribute('id')}"]`).click()
      await page.waitForFunction(([index, checked]) => {
        const input = document.querySelectorAll('[data-native-media="doubao"] input')[index]
        return input.checked === checked && !input.disabled
      }, [index, checked])
    }

    await picker.filter({ hasText: `Other ${kind}` }).click()
    await other.waitFor()
    assert.equal(await doubao.count(), 0)
    await page.evaluate(() => {
      window.addEventListener('oxlyc-open-model-catalog', event => { window.openedAccount = event.detail.account }, { once: true })
    })
    await connect.waitFor()
    await page.screenshot({ path: path.join(output, `doubao-${kind}-connect.png`), animations: 'disabled' })
    await connect.click()
    assert.equal(await page.evaluate(() => window.openedAccount), 'doubao')
    assert.equal((await snapshot()).meta.modelVendor, 'fixture')
    await toggle(true)
    await picker.click()
    await doubao.waitFor()
    assert.equal(await connect.count(), 0)
    await page.screenshot({ path: path.join(output, `doubao-${kind}-picker.png`), animations: 'disabled' })
    await page.getByPlaceholder('搜索', { exact: true }).fill('豆包')
    await other.waitFor({ state: 'detached' })
    assert.equal(await page.getByRole('option').count(), kind === 'image' ? 4 : 2)
    assert.equal(await page.getByRole('option', { name: /5\.0 Pro/ }).count(), 0)
    await doubao.click()
    const vendor = `doubao-native-${kind}`
    await page.waitForFunction(vendor => window.doubaoPicker.snapshot().meta?.modelVendor === vendor, vendor)
    const node = await snapshot()
    assert.equal(node.meta.modelKey, `${vendor}/${id}`)
    assert.equal(node.prompt, '保留这段提示词')
    await picker.filter({ hasText: name }).waitFor()
    await panel.getByRole('button', { name: '生成参数', exact: true }).click()
    await page.getByText('16:9', { exact: true }).waitFor()
    await page.getByText(kind === 'image' ? '透明背景' : '15s', { exact: true }).waitFor()
    await page.screenshot({ path: path.join(output, `doubao-${kind}-params.png`), animations: 'disabled' })
    await page.keyboard.press('Escape')
    await picker.click()
    const alternate = kind === 'image' ? /Seedream 4\.5/ : /Seedance 2\.0 Mini/
    await page.getByRole('option', { name: alternate }).click()
    await picker.filter({ hasText: alternate }).waitFor()
    assert.equal((await snapshot()).meta.modelKey, vendor + (kind === 'image' ? '/seedream-4.5' : '/seedance-2.0-mini'))
    if (kind === 'image') {
      await panel.getByRole('button', { name: '生成参数', exact: true }).click()
      await page.getByText('16:9', { exact: true }).waitFor()
      assert.equal(await page.getByText('透明背景', { exact: true }).count(), 0)
      await page.keyboard.press('Escape')
    } else {
      await panel.locator('.ProseMirror').fill('@Valeria Vance')
      await panel.locator('[data-smart-reference-trigger]').click()
      const report = page.getByRole('dialog', { name: '素材连线结果' })
      await report.getByText('Valeria Vance', { exact: true }).waitFor()
      assert.match(await report.locator('[data-reference-issue="unsupported"]').innerText(), /已找到素材/)
      assert.match(await report.innerText(), /Seedance 2\.0 Mini.*仅支持文生视频/)
      assert.deepEqual(await page.evaluate(() => window.doubaoPicker.edges()), [])
      assert.equal((await snapshot()).prompt, '@Valeria Vance')
      await report.getByRole('button', { name: '更换视频模型' }).click()
      await other.waitFor()
      await report.waitFor({ state: 'hidden' })
      assert.equal((await snapshot()).meta.modelKey, vendor + '/seedance-2.0-mini')
      await page.keyboard.press('Escape')
      console.log('PASS: text-only Doubao video reports the matched image and opens the model picker without creating an edge.')
    }
    await toggle(false)
    await picker.click()
    await other.waitFor()
    await doubao.waitFor({ state: 'detached' })
    await connect.waitFor()
    assert.equal((await snapshot()).meta.modelVendor, vendor, 'Disabling a provider must not silently switch the account')

    // The ordinary catalog configuration link should still work alongside
    // the direct account entry when there are no other enabled providers.
    await page.goto(`${base}/?kind=${kind}&empty`)
    await picker.filter({ hasText: '选择模型' }).click()
    await page.getByRole('button', { name: /去配置/ }).waitFor()
    await connect.waitFor()
    assert.equal(await page.getByRole('option').count(), 0)
  }
})
