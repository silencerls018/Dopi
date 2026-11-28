import assert from 'node:assert/strict'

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

export async function verifyConversationHandoff(app, page, sample, script) {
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
  const tasks = await app.evaluate(async (_electron, { projectId, payload }) => {
    const tasks = {}
    for (const mode of ['analysis', 'full']) {
      const send = args => globalThis.seedProjectDramaTask(projectId, args)
      const start = await send({ action: 'start', mode, scenes: ['01'] })
      const delta = structuredClone(payload)
      if (mode === 'analysis') Object.values(delta.assets).forEach(rows => rows.forEach(row => { row[2] = '' }))
      const receipt = await send({ action: 'submit', taskId: start.taskId, unitId: start.nextUnit.unitId, payload: delta })
      tasks[mode] = receipt.openAction
    }
    return tasks
  }, { projectId, payload })
  const openTask = action => page.evaluate(action => window.dispatchEvent(new CustomEvent('oxlyc:open-drama-assets', { detail: action })), action)
  const lib = page.getByRole('dialog', { name: '全剧资产库' })
  const panel = lib.getByRole('region', { name: '对话分析结果' })
  const closeLibrary = async () => {
    await panel.getByRole('button', { name: '返回资产库' }).click()
    await lib.getByRole('button', { name: '关闭全剧资产库' }).click()
    await lib.waitFor({ state: 'detached' })
  }
  await openTask(tasks.analysis)
  await panel.getByRole('button', { name: '人物关系图' }).click()
  await panel.getByRole('button', { name: '林岚与周叔，交票' }).click()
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
