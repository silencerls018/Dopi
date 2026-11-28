import { openCanvasConnection, refreshCanvasConnection, waitCanvasConnection } from './helpers/canvasConnection.mjs'
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-native-assistant.fixture.tsx', 'canvas-native-models', async (page, { base, output }) => {
  await page.goto(base)
  await page.getByText('Hermes 保存的原对话', { exact: true }).waitFor()
  await page.evaluate(() => {
    nativeCanvasAudit.modelOverrides.gemini = [
      { id: 'gemini-live', name: 'Gemini live', isDefault: true, reasoningEfforts: ['low', 'medium', 'high'], defaultReasoningEffort: 'high' },
      { id: 'claude-live', name: 'Claude live' },
      { id: 'gpt-live', name: 'GPT live' },
      { id: 'restricted', name: 'Restricted', unavailableReason: 'Account does not allow this model' },
    ]
  })
  await page.getByRole('button', { name: '选择本机智能体', exact: true }).click()
  // The first click switches from Hermes; the next opens the native selector.
  await page.getByRole('button', { name: '选择本机智能体', exact: true }).click()
  await page.getByRole('dialog', { name: '选择本机智能体', exact: true }).getByRole('button', { name: 'Gemini', exact: true }).click()
  const model = page.getByRole('combobox', { name: '本机对话模型' })
  const input = page.getByRole('textbox', { name: '画布助手输入' })
  const send = page.getByRole('button', { name: '发送', exact: true })
  await page.waitForFunction(() => document.querySelector('select[aria-label="本机对话模型"]')?.value === 'gemini-live')
  await page.getByRole('button', { name: '模型设置', exact: true }).waitFor()
  assert.equal(await model.locator('option').count(), 3)
  assert.equal(await model.locator('option[value="restricted"]').count(), 0)
  for (const selected of ['claude-live', 'gpt-live']) {
    await model.selectOption(selected)
    assert.equal(await page.getByRole('button', { name: /^推理强度：/ }).count(), 0)
  }
  await input.fill('只验证用户选定的模型')
  await send.click()
  await page.getByRole('button', { name: '停止回复' }).waitFor()
  const request = await page.evaluate(() => nativeCanvasAudit.requests.at(-1))
  assert.equal(request.model, 'gpt-live')
  assert.equal(request.reasoningEffort, undefined)
  const beforeFocus = await page.evaluate(() => nativeCanvasAudit.modelQueries.length)
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  assert.equal(await page.evaluate(() => nativeCanvasAudit.modelQueries.length), beforeFocus)
  await page.evaluate(() => nativeCanvasFixture.emit({ type: 'result', result: { text: '选择正确' } }))
  await send.waitFor()
  await model.selectOption('gemini-live')
  await page.getByRole('button', { name: '模型设置', exact: true }).click()
  await page.getByRole('dialog', { name: '模型设置', exact: true }).getByRole('button', { name: '低', exact: true }).click()
  await page.keyboard.press('Escape')
  await input.fill('低档验证')
  await send.click()
  await page.getByRole('button', { name: '停止回复' }).waitFor()
  assert.deepEqual(await page.evaluate(() => {
    const r = nativeCanvasAudit.requests.at(-1); return { model: r.model, reasoningEffort: r.reasoningEffort }
  }), { model: 'gemini-live', reasoningEffort: 'low' })
  await page.evaluate(() => nativeCanvasFixture.emit({ type: 'result', result: { text: '低档正确' } }))
  await send.waitFor()
  // A capability refresh must not silently replace the user's low setting with high.
  await input.fill('需要重新选择')
  await page.evaluate(() => {
    nativeCanvasAudit.modelOverrides.gemini[0].reasoningEfforts = ['high']
  })
  await refreshCanvasConnection(page)
  await page.getByText('之前选择的推理档位已不可用，请重新选择或重置；不会自动换档。', { exact: true }).waitFor()
  assert.equal(await send.isDisabled(), true)
  await page.getByRole('button', { name: '模型设置', exact: true }).click()
  await page.getByRole('dialog', { name: '模型设置', exact: true }).getByRole('button', { name: '高', exact: true }).click()
  assert.equal(await send.isEnabled(), true)
  await page.keyboard.press('Escape')
  await page.evaluate(() => { delete nativeCanvasAudit.modelOverrides.gemini[0].reasoningEfforts; delete nativeCanvasAudit.modelOverrides.gemini[0].defaultReasoningEffort })
  await refreshCanvasConnection(page)
  await page.getByRole('button', { name: '模型设置', exact: true }).click()
  await page.getByRole('button', { name: '重置失效推理设置', exact: true }).waitFor()
  assert.equal(await send.isDisabled(), true)
  await page.getByRole('button', { name: '重置失效推理设置', exact: true }).click()
  assert.equal(await send.isEnabled(), true)
  // A disappearing model remains the user's selection until they select another one.
  await page.evaluate(() => { nativeCanvasAudit.modelOverrides.gemini = nativeCanvasAudit.modelOverrides.gemini.filter(row => row.id !== 'gemini-live') })
  await refreshCanvasConnection(page)
  await page.getByRole('alert').getByText('请选择可用模型', { exact: true }).waitFor()
  assert.equal(await model.inputValue(), '')
  assert.equal(await send.isDisabled(), true)
  await model.selectOption('claude-live')
  assert.equal(await send.isEnabled(), true)
  assert.deepEqual(await page.evaluate(() => nativeCanvasAudit.modelRefreshes.slice(0, 2)), [false, false])
  assert.equal(await page.evaluate(() => nativeCanvasAudit.modelRefreshes.slice(2).every(Boolean)), true)
  // A desktop companion closes after discovery and restores canvas focus. That
  // focus must not open a second companion, including after manual refresh.
  await page.getByRole('button', { name: '选择本机智能体', exact: true }).click()
  await page.getByRole('dialog', { name: '选择本机智能体', exact: true }).getByRole('button', { name: 'TRAE CN', exact: true }).click()
  await page.getByRole('button', { name: '智能体连接设置' }).waitFor()
  await page.waitForFunction(() => nativeCanvasAudit.modelQueries.at(-1) === 'traedesktop')
  assert.equal(await page.evaluate(() => nativeCanvasAudit.modelRefreshes.at(-1)), false)
  const beforeDesktopFocus = await page.evaluate(() => nativeCanvasAudit.modelQueries.length)
  await page.evaluate(() => { for (let i = 0; i < 5; i++) window.dispatchEvent(new Event('focus')) })
  await page.waitForTimeout(150)
  assert.equal(await page.evaluate(() => nativeCanvasAudit.modelQueries.length), beforeDesktopFocus)
  await refreshCanvasConnection(page)
  await page.waitForFunction(count => nativeCanvasAudit.modelQueries.length === count + 1, beforeDesktopFocus)
  assert.equal(await page.evaluate(() => nativeCanvasAudit.modelRefreshes.at(-1)), true)
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await page.waitForTimeout(150)
  assert.equal(await page.evaluate(() => nativeCanvasAudit.modelQueries.length), beforeDesktopFocus + 1)
  await page.screenshot({ path: path.join(output, 'native-models.png') })
  console.log('PASS native models: unfiltered catalog, exact selection, per-model effort, unavailable choices, live refresh, stale setting rejection, no TRAE CN focus loop')
})
