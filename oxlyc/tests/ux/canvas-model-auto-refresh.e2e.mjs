import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'
import { waitCanvasConnection } from './helpers/canvasConnection.mjs'

await withProductionFixture('tests/ux/canvas-native-assistant.fixture.tsx', 'canvas-model-auto-refresh', async (page, { base }) => {
  await page.clock.install()
  await page.goto(base)
  const elapsed = () => page.clock.fastForward(301_000)
  const picker = page.getByRole('combobox', { name: '本机对话模型' })
  const draft = page.getByRole('textbox', { name: '画布助手输入' })
  const count = () => page.evaluate(() => nativeCanvasAudit.modelQueries.length)
  const select = async name => {
    await page.getByRole('button', { name: '选择本机智能体', exact: true }).click()
    if (name !== 'Codex') await page.getByRole('dialog', { name: '选择本机智能体', exact: true })
      .getByRole('button', { name, exact: true }).click()
    await waitCanvasConnection(page, `本机 ${name} 已连接`)
  }
  const publish = async (agent, id) => {
    const selected = await picker.inputValue()
    await page.evaluate(({ agent, selected, id }) => {
      nativeCanvasAudit.modelOverrides[agent] = [{ id: selected, name: '原模型' }, { id, name: id, isDefault: true }]
    }, { agent, selected, id })
    return selected
  }
  const option = id => picker.locator(`option[value="${id}"]`).waitFor({ state: 'attached', timeout: 5000 })

  const hermes = page.getByRole('combobox', { name: 'Hermes 对话模型', exact: true })
  await hermes.waitFor()
  await page.evaluate(() => { nativeCanvasAudit.extraHermesModel = 'Hermes 新模型' })
  await elapsed()
  await hermes.locator('option').filter({ hasText: 'Hermes 新模型' }).waitFor({ state: 'attached' })
  assert.equal(await count(), 0)
  for (const [agent, name] of [['codex', 'Codex'], ['workbuddy', 'WorkBuddy'], ['qoder', 'Qoder'], ['gemini', 'Gemini'],
    ['minimax', 'MiniMax Code'], ['trae', 'TRAE'], ['doubaocli', '豆包官方 CLI'], ['doubao', '豆包'], ['traedesktop', 'TRAE CN'], ['zcode', 'ZCode']]) {
    await select(name)
    await picker.selectOption({ index: 1 })
    const before = await count()
    const selected = await publish(agent, agent + '-new')
    await draft.fill(name + ' 的草稿')
    await elapsed()
    if (agent === 'traedesktop' || agent === 'doubao' || agent === 'zcode') {
      assert.equal(await count(), before, 'no unattended desktop interaction')
      await picker.dispatchEvent('pointerdown', { button: 0 })
    }
    await option(agent + '-new')
    assert.equal(await picker.inputValue(), selected)
    assert.equal(await draft.inputValue(), name + ' 的草稿')
    assert.equal(await count(), before + 1)
    assert.deepEqual(await page.evaluate(() => [nativeCanvasAudit.modelQueries.at(-1), nativeCanvasAudit.modelRefreshes.at(-1)]), [agent, true])
  }

  await select('Gemini')
  let before = await count()
  await page.getByRole('button', { name: '收起助手' }).click()
  await elapsed()
  assert.equal(await count(), before)
  await page.locator('.generation-canvas-v2-assistant__launcher').click()
  await waitCanvasConnection(page, '本机 Gemini 已连接')
  assert.equal(await count(), ++before)
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await elapsed()
  assert.equal(await count(), before)
  await page.evaluate(() => {
    delete document.visibilityState
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('focus'))
  })
  await waitCanvasConnection(page, '本机 Gemini 已连接')
  assert.equal(await count(), ++before)
  await page.clock.fastForward(61_000)
  await publish('gemini', 'gemini-early')
  await picker.dispatchEvent('keydown', { key: 'ArrowDown' })
  await option('gemini-early')
  assert.equal(await count(), ++before)
  await draft.fill('任务进行时不探测')
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await page.getByRole('button', { name: '停止回复' }).waitFor()
  await elapsed()
  assert.equal(await count(), before)
  await page.evaluate(() => nativeCanvasFixture.emit({ type: 'result', result: { text: '任务已完成' } }))
  await page.getByText('任务已完成', { exact: true }).waitFor()
  await waitCanvasConnection(page, '本机 Gemini 已连接')
  assert.equal(await count(), ++before)
  const selected = await picker.inputValue()
  await draft.fill('保留还没发出的文字')
  await page.evaluate(() => { nativeCanvasAudit.rejectNextModels = 'gemini' })
  await elapsed()
  await page.getByText(/模型列表更新失败，保留上次结果/).waitFor()
  assert.equal(await picker.inputValue(), selected)
  await page.evaluate(() => {
    nativeCanvasAudit.modelOverrides.gemini = [{ id: 'replacement', name: '新模型', isDefault: true }]
  })
  await elapsed()
  await option('replacement')
  assert.equal(await picker.inputValue(), '', 'do not silently move an explicit choice to a new default')
  assert.equal(await draft.inputValue(), '保留还没发出的文字')
  assert.equal(await page.getByRole('button', { name: '发送', exact: true }).isDisabled(), true)
  assert.equal(await count(), before + 2)
  console.log('PASS automatic model refresh: 10 native routes, Hermes, active/hidden/busy, picker, drafts and exact selections')
})
