import assert from 'node:assert/strict'

export function imageParameterModels(vendorKey, stamp) {
  return [
    { modelKey: 'lib-image-2.5-s', labelZh: '参数验收 Lib Image', meta: { archetypeId: 'libtv-lib-image-25-pro' } },
    { modelKey: 'mj-v8.2', labelZh: '参数验收 Midjourney', meta: { archetypeId: 'libtv-style-image-82', fixedOutputCount: 4 } },
    { modelKey: 'drama-flat-image', labelZh: '参数验收单图', meta: {} },
  ].map(model => ({ ...model, kind: 'image', vendorKey, enabled: true, createdAt: stamp, updatedAt: stamp }))
}

/** Exercise rendered popovers inside the library's native modal, without generating images. */
export async function verifyLibraryImageParameters(page, library, batch) {
  const host = library.locator('.drama-parameter-popovers')
  const panel = host.locator('[data-generation-parameter-panel]')
  const summary = batch.locator('[data-inline-summary]')
  const switchModel = async name => {
    await batch.locator('.node-inline-composer__model').click()
    const list = host.getByRole('listbox')
    await list.getByRole('option', { name }).click()
    await list.waitFor({ state: 'hidden' })
  }
  const dismiss = async () => {
    await page.keyboard.press('Escape')
    await panel.waitFor({ state: 'hidden' })
    assert.ok(await batch.isVisible())
  }
  await switchModel(/参数验收 Lib Image/)
  await summary.click()
  const ratios = panel.getByRole('group', { name: '比例', exact: true })
  assert.equal(await ratios.evaluate(node => getComputedStyle(node).display), 'grid')
  await ratios.getByRole('button', { name: '9:16', exact: true }).click()
  await panel.getByRole('button', { name: '4K', exact: true }).click()
  await panel.getByRole('button', { name: '2', exact: true }).click()
  assert.equal(await panel.locator('[data-inline-quantity]').count(), 0)
  await dismiss()
  assert.match(await summary.getAttribute('title'), /9:16.*4K.*2个/)
  await batch.locator('[data-inline-advanced]').click()
  await panel.getByRole('button', { name: 'transparent', exact: true }).click()
  await dismiss()
  await switchModel(/参数验收 Midjourney/)
  await summary.click()
  assert.equal(await panel.locator('[data-fixed-output-count="4"]').count(), 1)
  assert.equal(await panel.locator('[data-inline-quantity]').count(), 0)
  await dismiss()
  await switchModel(/参数验收单图/)
  await summary.click()
  await panel.locator('[data-inline-quantity]').getByRole('button', { name: '3个', exact: true }).click()
  await dismiss()
  assert.match(await summary.getAttribute('title'), /3个/)
}
