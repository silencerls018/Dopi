import assert from 'node:assert/strict'

const analysisTrigger = library => library.getByRole('button', { name: '分析任务', exact: true })
async function openAnalysisTasks(library) {
  const trigger = analysisTrigger(library)
  await trigger.click()
  const tasks = library.getByRole('navigation', { name: '对话分析任务' })
  await tasks.waitFor()
  return tasks
}

/** Send only one original sample scene and the assets actually listed for it. */
export function scenePayload(raw, sc) {
  const response = { ...raw, meta: { ...raw.meta, character_relations: raw.meta.character_relations.filter(r => r.sceneId === sc) },
    rows: raw.rows.filter(row => row.sc === sc), scene_index: raw.scene_index.filter(scene => scene.sc === sc),
    source_check: { [sc]: raw.source_check[sc] } }
  response.assets = Object.fromEntries(Object.entries(raw.assets).map(([category, rows]) => [
    category, rows.filter(([, scope]) => scope.match(/\d+/g)?.includes(sc)).map(([name, , prompt]) => [name, '场次 ' + sc, prompt]),
  ]))
  response.asset_versions = Object.fromEntries(Object.entries(raw.asset_versions).map(([category, versions]) => {
    const names = new Set(response.assets[category].map(([name]) => name))
    return [category, Object.fromEntries(Object.entries(versions).filter(([name]) => names.has(name)).map(([name, spec]) => [name,
      spec.states ? { ...spec, states: spec.states.filter(state => state.scenes.includes(sc)).map(state => ({ ...state, scenes: [sc] })) } : spec,
    ]))]
  }))
  const propSpecs = response.asset_versions['道具资产'] ??= {}
  for (const [name] of response.assets['道具资产']) {
    propSpecs[name] = { ...propSpecs[name], production: { status: 'independent', reason: '线索特写要清楚呈现并且在镜头间保持外观一致。' } }
  }
  const costumes = new Set(response.assets['人物资产'].map(([name]) => name))
  response.look_edits = Object.fromEntries(Object.entries(raw.look_edits).filter(([name]) => costumes.has(name)))
  return response
}

/** Exercise both meanings of 4/5 through the native library and the main canvas composer. */
export async function verifyAnalysisResume(app, page, pageErrors) {
  const projectId = 'drama-resume-test'
  const scenes = ['售票厅', '闸机口', '候车室', '站台', '末班车厢'].map((place, index) => {
    const sc = String(index + 1).padStart(2, '0')
    return { sc, place, heading: 'SC' + sc + ' ' + place, quote: '灯光照亮了' + place + '。' }
  })
  await page.evaluate(async ({ projectId, scenes }) => {
    const content = scenes.flatMap(({ heading, quote }) => [heading, quote]).map(text => ({ type: 'paragraph', content: [{ type: 'text', text }] }))
    await window.oxlycDesktop.projects.create({ id: projectId, name: '续接分场验收', payload: {
      generationCanvas: { nodes: [], edges: [], groups: [], selectedNodeIds: [] },
      workbenchDocument: { version: 1, title: '夜班列车', updatedAt: Date.now(), contentJson: { type: 'doc', content } },
    } })
    location.hash = '/studio'
  }, { projectId, scenes })
  await page.reload()
  await page.locator('[data-project-card]').filter({ hasText: '续接分场验收' }).locator('.library-project-cover').click()
  await page.locator('.workbench-shell__body[aria-busy="false"]').waitFor()
  await page.getByRole('button', { name: '画布', exact: true }).click()
  const send = args => app.evaluate((_electron, { projectId, args }) => globalThis.seedProjectDramaTask(projectId, args), { projectId, args })
  const start = await send({ action: 'start', mode: 'full', rules: '简短描述原文地点中的灯光。' })
  const taskId = start.taskId
  assert.match(taskId, /^[a-f0-9]{64}$/u)
  const submitScene = async index => {
    const { sc, heading, place, quote } = scenes[index]
    const { nextUnit } = await send({ action: 'next', taskId })
    assert.equal(nextUnit.heading, heading)
    await send({ action: 'submit', taskId, unitId: nextUnit.unitId, payload: {
      meta: { title: '夜班列车' }, roles: [], rows: [],
      assets: { 人物资产: [], 道具资产: [], 场景资产: [[place, '场次 ' + sc, place + '的夜景。']] },
      scene_index: [{ sc, scname: place, scenes: [place], source_heading: index === 0 ? 'SC01 错误的原文标题' : heading }],
      source_check: { [sc]: [{ quote, scenes: [place] }] },
    } })
  }
  for (let index = 0; index < 4; index++) await submitScene(index)
  const assertCollecting = async () => {
    const { tasks } = await send({ action: 'status' })
    assert.deepEqual(tasks.map(t => [t.taskId, t.status, t.completed, t.total]), [[taskId, 'collecting', 4, 5]])
  }
  const openLibrary = async () => {
    await page.locator('.generation-canvas-v2__stage').hover()
    await page.getByRole('button', { name: '全剧资产库', exact: true }).click()
    const child = app.windows().find(window => window !== page && !window.isClosed()) ?? await app.waitForEvent('window')
    child.on('pageerror', e => pageErrors.push(e.message))
    return child.getByRole('dialog', { name: '全剧资产库' })
  }
  const resume = scope => scope.getByRole('button', { name: '在画布助手继续', exact: true })
  const draft = page.getByRole('textbox', { name: '画布助手输入', exact: true })
  const verifyDraft = async expected => {
    await draft.waitFor()
    await page.waitForFunction(taskId => document.querySelector('textarea[aria-label="画布助手输入"]')?.value.includes(taskId), taskId)
    const text = await draft.inputValue()
    assert.match(text, expected)
    assert.equal(await page.locator('.canvas-chat__message[data-role="user"]').count(), 0)
    assert.equal(await page.getByRole('region', { name: '排队消息' }).count(), 0)
    assert.deepEqual(await app.evaluate(() => globalThis.unexpectedResumeCalls ?? []), [])
    await assertCollecting()
    return text
  }
  await assertCollecting()
  let library = await openLibrary()
  let tasks = await openAnalysisTasks(library)
  await tasks.getByText(/待继续/u).first().waitFor()
  assert.match(await tasks.innerText(), /4\s*\/\s*5/u)
  await resume(tasks).click()
  await verifyDraft(/SC05\s+末班车厢/u)
  await draft.fill('')

  // The fifth submission triggers a real final check. Only the first scene has a bad heading.
  await assert.rejects(submitScene(4), /原文标题找不到/u)
  assert.ok((await send({ action: 'status', taskId })).recovery.units.some(unit => unit.matchesScene === '01'))
  library = await openLibrary()
  tasks = await openAnalysisTasks(library)
  await tasks.getByText(/待修正/u).first().waitFor()
  await resume(tasks).waitFor()
  await tasks.getByRole('button', { name: /4\s*\/\s*5/u }).click()
  const detail = library.getByRole('region', { name: '对话分析结果' })
  await resume(detail).waitFor()
  assert.match(await detail.innerText(), /修正|校验|校核/u)
  assert.equal(await detail.getByRole('button', { name: '预览入库' }).count(), 0)
  assert.equal(await detail.getByRole('button', { name: '铺入资产库' }).count(), 0)
  await resume(detail).click()
  const repairDraft = await verifyDraft(/修正|校验|校核/u)
  assert.match(repairDraft, /第\s*01\s*场原文标题找不到/u)
  assert.doesNotMatch(repairDraft, /SC05\s+末班车厢/u)
  assert.ok(!(await page.evaluate(async id => (await window.oxlycDesktop.dramaAssets.read(id)).document, projectId))?.appliedAnalysisTasks?.includes(taskId))
  console.log('Verified a single interrupted task resumes as an unsent canvas draft, and a rejected fifth submission opens repair for the same task.')
}

async function verifyUnpublishedLibraryHome(app, page, projectId, payload, previewLayout) {
  const childErrors = []
  await page.getByRole('button', { name: '画布', exact: true }).click()
  await page.locator('.generation-canvas-v2__stage').hover()
  const open = async () => {
    const created = app.waitForEvent('window')
    await page.getByRole('button', { name: '全剧资产库', exact: true }).click()
    const child = await created
    child.on('pageerror', error => childErrors.push(error.message))
    return child
  }
  const home = async child => {
    const library = child.getByRole('dialog', { name: '全剧资产库' })
    const start = library.getByRole('region', { name: '资产档案', exact: true })
    await start.getByRole('heading', { name: '建立全剧资产库' }).waitFor({ timeout: 8000 })
    const views = library.getByRole('navigation', { name: '资产库视图' })
    assert.equal(await views.getByRole('button').count(), 3)
    await views.getByRole('button', { name: '资产档案', exact: true, pressed: true }).waitFor()
    for (const name of ['分析剧本', '添加资产', '导入已有工作稿']) {
      await start.getByRole('button', { name, exact: true }).waitFor()
    }
    assert.equal(await library.getByRole('button', { name: '批量制作', exact: true }).count(), 0)
    assert.equal(await library.locator('.drama-card[id]').count(), 0)
    return library
  }
  const read = () => page.evaluate(id => window.oxlycDesktop.dramaAssets.read(id), projectId)
  const send = args => app.evaluate((_electron, { projectId, args }) => globalThis.seedProjectDramaTask(projectId, args), { projectId, args })
  const initial = await read()
  assert.equal(initial.document, null)
  let child = await open()
  const empty = await home(child)
  const views = empty.getByRole('navigation', { name: '资产库视图' })
  for (const name of ['按场制作', '人物关系', '资产档案']) {
    await views.getByRole('button', { name, exact: true }).click()
    assert.equal(await views.getByRole('button', { name, exact: true }).getAttribute('aria-pressed'), 'true')
  }
  await child.close()
  const started = await send({ action: 'start', mode: 'full', scenes: ['01'] })
  child = await open()
  let library = await home(child)
  const tasks = () => library.getByRole('navigation', { name: '对话分析任务' })
  const result = () => library.getByRole('region', { name: '对话分析结果' })
  await analysisTrigger(library).getByText('待继续').waitFor()
  assert.equal(await tasks().count(), 0)
  await openAnalysisTasks(library)
  await tasks().getByRole('button', { name: /待继续/ }).click()
  await result().getByRole('button', { name: '在画布助手继续' }).waitFor()
  assert.equal(await result().getByRole('button', { name: '预览入库' }).count(), 0)
  assert.equal(await result().getByRole('button', { name: '铺入资产库' }).count(), 0)
  await result().getByRole('button', { name: '返回资产库' }).click()
  await home(child)
  await child.close()
  if (previewLayout) payload.meta.todos = [...payload.meta.todos, '请按场次逐行核对人物造型与资产名称，并记录道具在下一场的位置。'.repeat(8)]
  const receipt = await send({ action: 'submit', taskId: started.taskId, unitId: started.nextUnit.unitId, payload })
  assert.equal(receipt.status, 'ready')
  const waiting = await send({ action: 'start', mode: 'full', scenes: ['02'] })
  const analysis = await send({ action: 'start', mode: 'analysis', scenes: ['01'] })
  const draft = structuredClone(payload)
  Object.values(draft.assets).forEach(rows => rows.forEach(row => { row[2] = '' }))
  const propName = draft.assets['道具资产'][0][0]
  draft.asset_versions['道具资产'][propName].production = { status: 'review', reason: '待确认是否单独制作' }
  assert.equal((await send({ action: 'submit', taskId: analysis.taskId, unitId: analysis.nextUnit.unitId, payload: draft })).status, 'analysis')
  child = await open()
  library = await home(child)
  await analysisTrigger(library).getByText('3 待处理').waitFor()
  await openAnalysisTasks(library)
  assert.match(await tasks().getByRole('group').first().innerText(), /待入库/u)
  await tasks().getByRole('button', { name: /分析草稿/ }).click()
  await result().getByRole('button', { name: '补写缺失提示词' }).waitFor()
  await result().getByRole('button', { name: '铺入资产库', exact: true }).waitFor()
  assert.match(await result().innerText(), /项待写词/u)
  assert.match(await result().innerText(), /新道具单独建卡.*道具制作取舍/u)
  assert.equal(await result().getByRole('button', { name: '预览入库' }).count(), 0)
  await result().getByRole('button', { name: '返回资产库' }).click()
  await openAnalysisTasks(library)
  await tasks().getByRole('button', { name: /待继续/ }).waitFor()
  await tasks().getByRole('button', { name: /待入库.*审核工作稿/ }).click()
  await result().getByRole('button', { name: '预览入库', exact: true }).waitFor()
  assert.equal(await result().getByRole('button', { name: '铺入资产库' }).count(), 0)
  await result().getByRole('button', { name: '预览入库', exact: true }).click()
  await result().getByRole('button', { name: '铺入资产库', exact: true }).waitFor()
  if (previewLayout) {
    const { verifyAnalysisImportLayout } = await import('./drama-analysis-import-layout.mjs')
    await verifyAnalysisImportLayout(app, child, result())
  }
  assert.deepEqual(await read(), initial, 'Previewing a ready result must keep the formal library unchanged')
  await result().getByRole('button', { name: '返回资产库' }).click()
  await home(child)
  await openAnalysisTasks(library)
  await tasks().getByRole('button', { name: /待入库/ }).waitFor()
  await child.close()
  child = await open()
  library = await home(child)
  await openAnalysisTasks(library)
  await tasks().getByRole('button', { name: /待入库/ }).waitFor()
  assert.deepEqual(await read(), initial)
  assert.equal((await send({ action: 'status', taskId: started.taskId })).status, 'ready')
  assert.equal((await send({ action: 'status', taskId: waiting.taskId })).status, 'collecting')
  assert.equal((await send({ action: 'status', taskId: analysis.taskId })).status, 'analysis')
  if (!previewLayout) {
    await tasks().getByRole('button', { name: /分析草稿/ }).click()
    await result().getByText('查看资产草稿', { exact: true }).click()
    await result().getByRole('button', { name: '铺入资产库', exact: true }).click()
    await result().waitFor({ state: 'detached' })
    await library.getByRole('button', { name: '详情', exact: true, pressed: true }).waitFor()
    await library.getByRole('button', { name: '总览', exact: true }).click()
    const overview = library.getByRole('region', { name: '资产总览', exact: true })
    const categories = library.getByRole('group', { name: '资产分类' })
    for (const name of [/^全部\s*\d+/, /^角色\s*\d+/, /^场景\s*\d+/, /^道具\s*\d+/]) {
      await categories.getByRole('button', { name }).waitFor()
    }
    await categories.getByRole('button', { name: /^道具/ }).click()
    await categories.getByRole('button', { name: /^道具/, pressed: true }).waitFor()
    const search = library.getByRole('searchbox', { name: '搜索资产' })
    await search.fill(propName)
    await overview.getByRole('article', { name: propName, exact: true }).waitFor()
    await search.fill('')
    await categories.getByRole('button', { name: /^全部/ }).click()
    const tools = library.locator('details.drama-management')
    const trigger = tools.locator(':scope > summary')
    await trigger.click()
    await tools.getByRole('button', { name: '道具制作取舍' }).waitFor()
    await trigger.click()
    const saved = (await read()).document
    assert.deepEqual(saved.appliedAnalysisTasks, [analysis.taskId])
    assert.deepEqual(saved.generation, {})
    assert.equal(saved.library.assets.length, Object.values(draft.assets).flat().length)
    assert.ok(saved.library.assets.every(asset => !asset.prompt))
    assert.equal(saved.library.assets.find(asset => asset.canonicalName === propName).propProduction.decision, 'independent')
    assert.equal((await send({ action: 'status', taskId: analysis.taskId })).status, 'published')
    await openAnalysisTasks(library)
    await tasks().getByRole('button', { name: /已入库/ }).click()
    await result().getByText(/^已入库/u).waitFor()
    assert.equal(await result().getByRole('button', { name: '铺入资产库' }).count(), 0)
    assert.equal(await result().getByRole('button', { name: '补写缺失提示词' }).count(), 0)
    console.log('Verified draft cards appear immediately, including undecided props, with empty prompts and no generation.')
  }
  await child.close()
  assert.deepEqual(childErrors, [])
  console.log('Verified the native library home with no assets, a collecting task and a ready task. Preview, return and reopen kept the library and task unchanged.')
}

export async function verifyConversationHandoff(app, page, sample, script, { nativeEscape = false, unpublishedHome = false, previewLayout = false } = {}) {
  const projectId = 'drama-dialogue-delivery'
  await page.evaluate(async ({ projectId, script }) => {
    const content = script.split(/\r?\n/).filter(Boolean).map(line => ({ type: 'paragraph', content: [{ type: 'text', text: line }] }))
    await window.oxlycDesktop.projects.create({ id: projectId, name: '对话交稿验收', payload: {
      generationCanvas: { nodes: [], edges: [], groups: [], selectedNodeIds: [] },
      workbenchDocument: { version: 1, title: '末班车', contentJson: { type: 'doc', content }, updatedAt: Date.now() },
    } })
    location.hash = '/studio'
  }, { projectId, script })
  await page.reload()
  await page.locator('[data-project-card]').filter({ hasText: '对话交稿验收' }).locator('.library-project-cover').click()
  await page.locator('.workbench-shell__body[aria-busy="false"]').waitFor()
  const payload = scenePayload(sample, '01')
  if (unpublishedHome || previewLayout) return await verifyUnpublishedLibraryHome(app, page, projectId, payload, previewLayout)
  const tasks = await app.evaluate(async (_electron, { projectId, payload }) => {
    const tasks = {}
    for (const mode of ['analysis', 'full']) {
      const send = args => globalThis.seedProjectDramaTask(projectId, args)
      const start = await send({ action: 'start', mode, scenes: ['01'], ...(mode === 'full' && { promptSkill: '' }) })
      if (!start.nextUnit) throw new Error('Expected the first handoff scene, received ' + start.status)
      const delta = structuredClone(payload)
      if (mode === 'analysis') Object.values(delta.assets).forEach(rows => rows.forEach(row => { row[2] = '' }))
      const receipt = await send({ action: 'submit', taskId: start.taskId, unitId: start.nextUnit.unitId, payload: delta })
      tasks[mode] = receipt.openAction
    }
    return tasks
  }, { projectId, payload })
  const openTask = action => page.evaluate(action => window.dispatchEvent(new CustomEvent('oxlyc:open-drama-assets', { detail: action })), action)
  if (nativeEscape) {
    const opened = app.waitForEvent('window')
    await openTask(tasks.full)
    const child = await opened
    const library = child.getByRole('dialog', { name: '全剧资产库' })
    const result = library.getByRole('region', { name: '对话分析结果' })
    const trigger = analysisTrigger(library)
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt > 0) await openTask(tasks.full)
      await result.getByRole('button', { name: '预览入库' }).waitFor()
      await child.keyboard.press('Escape')
      await result.waitFor({ state: 'detached' })
      await trigger.waitFor({ timeout: 5000 })
    }
    const tasksNav = await openAnalysisTasks(library)
    await child.keyboard.press('Escape')
    await tasksNav.waitFor({ state: 'hidden' })
    await trigger.and(child.locator(':focus')).waitFor()
    await trigger.press('Enter')
    await tasksNav.getByRole('button', { name: /待入库/ }).click({ timeout: 5000 })
    await result.getByRole('button', { name: '预览入库' }).click()
    await result.getByRole('button', { name: '铺入资产库' }).click()
    await openAnalysisTasks(library)
    const entry = tasksNav.getByRole('button', { name: /已入库/ })
    await entry.click()
    for (let attempt = 0; attempt < 2; attempt++) {
      await result.getByRole('button', { name: '返回资产库' }).waitFor()
      await child.keyboard.press('Escape')
      await result.waitFor({ state: 'detached' })
      await library.getByRole('button', { name: '详情', exact: true, pressed: true }).waitFor({ timeout: 5000 })
      await trigger.and(child.locator(':focus')).waitFor()
      if (attempt === 0) {
        await trigger.press('Enter')
        await entry.press('Enter')
      }
    }
    console.log('Verified Escape returns from a published analysis to the native library and restores keyboard access.')
    return
  }
  const lib = page.getByRole('dialog', { name: '全剧资产库' })
  const panel = lib.getByRole('region', { name: '对话分析结果' })
  const closeLibrary = async () => {
    await panel.getByRole('button', { name: '返回资产库' }).click()
    await lib.getByRole('button', { name: '关闭全剧资产库' }).click()
    await lib.waitFor({ state: 'detached' })
  }
  await openTask(tasks.analysis)
  await panel.getByRole('button', { name: '人物关系图' }).click()
  await panel.getByRole('combobox', { name: '聚焦人物', exact: true }).selectOption('LIN')
  await panel.getByRole('button', { name: '查看与周叔的关系依据 · 交票', exact: true }).click()
  await panel.getByText('周叔 → 林岚', { exact: true }).waitFor()
  await panel.getByText('平静地把一张缺角的红车票递给她', { exact: true }).waitFor()
  assert.equal(await panel.getByRole('button', { name: '打开全屏总表' }).count(), 0)
  await panel.getByRole('button', { name: '补写缺失提示词' }).click()
  await lib.getByRole('region', { name: '批量写提示词' }).getByRole('button', { name: '关闭' }).click()
  await closeLibrary()

  await openTask(tasks.full)
  await panel.getByRole('button', { name: '定位资产提示词.md', exact: true }).waitFor()
  await panel.getByRole('button', { name: '打开全屏总表' }).click()
  await lib.frameLocator('iframe[title="全场次总表"]').locator('#directory').waitFor()
  await lib.locator('.drama-original').getByRole('button', { name: '返回资产库' }).click()
  await panel.getByRole('button', { name: '预览入库' }).click()
  await panel.getByRole('button', { name: '铺入资产库' }).click()
  await panel.waitFor({ state: 'detached' })
  const persisted = await page.evaluate(async id => (await window.oxlycDesktop.dramaAssets.read(id)).document, projectId)
  assert.deepEqual(persisted.library.scenes.map(s => s.id), ['01'])
  assert.equal(persisted.library.assets.length, Object.values(payload.assets).flat().length)
  assert.deepEqual(persisted.library.characterRelations, payload.meta.character_relations)
  assert.deepEqual(persisted.appliedAnalysisTasks, [tasks.full.taskId])
  await lib.getByRole('button', { name: '关闭全剧资产库' }).click()
  await openTask(tasks.full)
  await panel.getByText(/已入库/).waitFor()
  assert.equal(await panel.getByRole('button', { name: '预览入库' }).count(), 0)
  await closeLibrary()
  console.log('Verified project analysis handoff, scoped relationship evidence, analysis-only writing entry, verified HTML and durable import.')
}
