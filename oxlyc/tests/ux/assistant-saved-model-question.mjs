import assert from 'node:assert/strict'

// Seed the old persisted format. A later free-text exchange used to disable the
// only actionable card and leave a list of models from the excluded vendor.
export async function verifySavedModelQuestion(app) {
  const page = await app.firstWindow()
  const projectId = 'qa-saved-model-question'
  await page.waitForLoadState('domcontentloaded')
  await page.evaluate(async id => {
    const bridge = window.oxlycDesktop
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    const canvasId = 'canvas-1-1'
    localStorage.setItem('oxlyc:canvas-assistant:v1:' + JSON.stringify([id, canvasId]),
      JSON.stringify({ mode: 'native', agent: 'workbuddy', modelsByAgent: { workbuddy: 'qa' } }))
    const snapshot = { nodes: [{ id: 'qa-shot', kind: 'video', title: '镜头', position: { x: 100, y: 100 } }], edges: [], groups: [] }
    await bridge.projects.create({ id, name: '历史模型卡验收', version: 2, payload: {
      generationCanvas: snapshot, activeGenerationCanvasId: canvasId,
      generationCanvases: [{ id: canvasId, name: '1-1', createdAt: 1, updatedAt: 1, snapshot }],
    } })
    const api = bridge.modelCatalog
    for (const vendor of ['libtv-live', 'sixhome']) await api.upsertVendorApiKeyAsync(vendor, { apiKey: 'local-test-only', enabled: true })
    const savedModel = { vendor: 'sixhome', modelKey: 'gpt-image-2.5-sunburst' }
    for (const phase of ['initial', 'edit']) await api.setShotBlockingModelPreference(phase, savedModel)
    const rows = await api.listModelsAsync({ kind: 'image', enabled: true, includeImageTaskKinds: true })
    const oldOptions = rows.filter(row => row.vendorKey === 'libtv-live' && row.imageTaskKinds?.includes('image_edit')).slice(0, 5)
      .map((row, i) => ({ id: 'model-' + i, label: 'LibTV · ' + row.labelZh,
        value: '站位改图模型：LibTV · ' + row.labelZh + ' [libtv-live/' + row.modelKey + ']' }))
    if (oldOptions.length !== 5) throw Error('Expected five old LibTV edit options')
    const question = { id: 'qa-edit-question', prompt: '这次站位的垫图改图用哪个模型？选好后会记住，下次沿用。',
      options: [...oldOptions, { id: 'more', label: '更多可用模型', value: '请继续列出站位垫图改图模型，从第 6 项开始。' }] }
    const messages = [
      ['user', '改图我想用别的，让我选一下'], ['assistant', '请从这些模型里选。'],
      ['user', '不要 LibTV 的'], ['assistant', '可以报模型名。'],
      ['user', '按钮呢？'], ['assistant', '这张卡需要一页一页翻。'],
      ['user', '你最多显示5个按钮？？'], ['assistant', '每页五个模型。'],
      ['user', '搞个下来菜单呢？'], ['assistant', '只有翻页按钮。'],
      ['user', '我都说了不要显示libtv的你怎么还是先呢显示别的模型'], ['assistant', '你可以再翻几页。'],
    ].map(([role, content], i) => ({ role, content, id: 'qa-msg-' + i, createdAt: Date.now() + i,
      ...(i === 5 && { canvasActivity: [{ id: 'qa-ask', kind: 'question', toolName: 'oxlyc_ask_user', label: '等待你的选择', status: 'done', question }] }) }))
    const thread = { id: 'qa-model-thread', title: '改图模型', createdAt: Date.now(), updatedAt: Date.now(), messages }
    const delivery = { id: 'qa-delivery', role:'assistant', content:'站位图已经放到画布。', createdAt: Date.now() - 1,
      canvasActivity:[{ id:'qa-gen', toolName:'oxlyc_generate', label:'生成素材', status:'done',
        targetCanvasId:canvasId, blockingForVideoNodeId:'qa-shot', references:[{kind:'node',projectId:id,canvasId,id:'qa-image'}] }] }
    const hermesThread = {...thread, id:'qa-shared-thread', messages:[delivery,...messages]}
    await bridge.conversations.write(id, { roles: {
      ['canvas-native-workbuddy:' + canvasId]: { generation: { activeId: thread.id, threads: [thread] } },
      'canvas-assistant': {generation:{activeId:hermesThread.id,threads:[hermesThread]}},
    } })
    location.hash = '/studio?projectId=' + id
  }, projectId)
  await page.reload()
  await page.locator('[data-node-id="qa-shot"]').first().waitFor({ timeout: 45000 })
  const launcher = page.locator('.generation-canvas-v2-assistant__launcher')
  if (await launcher.isVisible()) await launcher.click()
  await page.getByText('你可以再翻几页。', { exact: true }).waitFor()
  const picker = page.getByRole('region', { name: '选择站位图垫图改图模型' }).last()
  const select = picker.getByRole('combobox', { name: '垫图改图模型', exact: true })
  await select.waitFor()
  const choices = await select.locator('option').evaluateAll(items => items.map(item => item.value).filter(Boolean).map(value => JSON.parse(value)))
  assert.ok(choices.length > 1 && choices.every(([vendor]) => vendor === 'sixhome'), 'Only allowed, connected edit models should be selectable')
  assert.equal(await picker.getByRole('combobox', { name: '首图模型', exact: true }).count(), 0)
  const choice = choices.find(([, key]) => key !== 'gpt-image-2.5-sunburst')
  const input = page.getByRole('textbox', { name: '画布助手输入' })
  await input.fill('稍后要发的草稿')
  await select.selectOption(JSON.stringify(choice))
  assert.equal(await app.evaluate(() => Boolean(global.pendingWorkBuddy)), false, 'Browsing must not start an assistant turn')
  await picker.getByRole('button', { name: '使用所选模型并继续' }).click()
  await page.locator('.canvas-chat__waiting').getByText('WorkBuddy 等待测试回包', { exact: true }).waitFor()
  const message = await app.evaluate(() => {
    global.connectWorkBuddyTools()
    return global.pendingWorkBuddy.input.message
  })
  assert.ok(message.includes('站位改图模型：') && message.includes('[' + choice.join('/') + ']'))
  const saved = await page.evaluate(() => window.oxlycDesktop.modelCatalog.getShotBlockingModelPreferences())
  assert.deepEqual(saved.selected.initial, { vendor: 'sixhome', modelKey: 'gpt-image-2.5-sunburst' })
  assert.deepEqual(saved.selected.edit, { vendor: choice[0], modelKey: choice[1] })
  assert.equal(await input.inputValue(), '稍后要发的草稿')
  assert.equal(await app.evaluate(() => global.blockingProvider.forms.length), 0)
  await app.evaluate(() => { global.pendingWorkBuddy.endTools(); global.pendingWorkBuddy.finish('改图模型已选好。') })
  await page.getByText('改图模型已选好。', { exact: true }).waitFor()
  await page.getByRole('button',{name:'Hermes 模式',exact:true}).click()
  await page.getByText('站位图已经放到画布。',{exact:true}).waitFor()
  await select.waitFor()
  assert.deepEqual(await select.locator('option').evaluateAll(items => items.map(item => item.value).filter(Boolean).map(value => JSON.parse(value))), choices)
  console.log('PASS · 旧聊天末尾可直接选非 LibTV 改图模型，保留首图和草稿，未提交生图')
}
