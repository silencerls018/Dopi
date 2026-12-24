import assert from 'node:assert/strict'

// Serialized into the isolated Electron main process. Only the model's tool arguments are scripted.
export function installCanvasCardFixture(root) {
  const projectId = 'drama-ui-test'
  const load = name => require(require('node:path').join(root, 'dist-electron', name + '.js'))
  const directory = () => load('projects/repository').projectDirById(projectId)
  globalThis.readCanvasLibrary = () => load('dramaAssets/libraryStore').readDramaDocument(directory(), projectId)
  globalThis.submitCanvasBreakdown = async () => {
    const { beginCanvasAssistantTurn, scopedCanvasParams, resolveCanvasRequest, observeCanvasAssistantCall,
      assertCanvasAssistantAction, presentCanvasWritingChoice } = load('capabilityCore/canvasAssistantScope')
    const { invokeProjectDrama } = load('capabilityCore/dramaProjectBridge')
    const { DRAMA_ANALYSIS_METHOD } = load('shared/dramaAnalysisTool')
    const { CANVAS_INTENT_METHOD } = load('shared/canvasRequestIntent')
    const scope = { projectId, canvasId: 'canvas-1-1', threadId: 'asset-cards', agent: 'codex' }
    const events = []
    const message = '帮我拆资产\nSC02 车厢 夜 内\n乘客捡起车票。'
    const release = beginCanvasAssistantTurn({ ...scope, message }, event => events.push(event))
    try {
      const scoped = (method, args) => scopedCanvasParams(scope, method, { ...args, canvasIntentCheck: true })
      resolveCanvasRequest(scoped(CANVAS_INTENT_METHOD, { userQuote: '帮我拆资产', target: '车厢资产', effects: ['edit'] }))
      const call = args => {
        const params = scoped(DRAMA_ANALYSIS_METHOD, args)
        return observeCanvasAssistantCall(scope, DRAMA_ANALYSIS_METHOD, params, async () => {
          assertCanvasAssistantAction(params, DRAMA_ANALYSIS_METHOD)
          const result = await invokeProjectDrama(projectId, DRAMA_ANALYSIS_METHOD, params, true)
          return presentCanvasWritingChoice(params, DRAMA_ANALYSIS_METHOD, result)
        })
      }
      const job = await call({ action: 'start' })
      if (!job.nextUnit) throw new Error('拆资产未取得剧本段落，状态为 ' + job.status)
      const payload = {
        meta: { title: '车厢' }, roles: [], rows: [],
        assets: { 人物资产: [], 场景资产: [], 道具资产: [['车票', '场次 02', '']] },
        scene_index: [{ sc: '02', scname: '车厢', props: ['车票'] }],
        source_check: { '02': [{ quote: '乘客捡起车票。', props: ['车票'] }] },
      }
      const receipt = await call({ action: 'submit', taskId: job.taskId, unitId: job.nextUnit.unitId, payload })
      return { receipt, mode: job.mode, questions: events.filter(event => event.kind === 'question') }
    } finally {
      release()
    }
  }
  globalThis.seedCanvasIdentityReview = () => {
    const { revision, document } = globalThis.readCanvasLibrary()
    const character = (id, name) => ({
      id, name, canonicalName: name, category: 'character', prompt: '手改提示词 ' + name, sourcePrompt: '初稿 ' + name,
      sourceName: '林岚', subjectId: 'role:' + id, subject: name, isLead: false, variant: '', scope: '02',
      archived: false, dependencies: [], states: [], usages: [],
    })
    const original = character('lin', '林岚')
    const pending = character('lin-new', '林岚（乘客）')
    pending.identityReview = { originalName: '林岚', candidateIds: [original.id], reason: '存在同名人物' }
    const library = { ...document.library, assets: [...document.library.assets, original, pending] }
    const saved = load('dramaAssets/libraryStore').writeDramaDocument(directory(), projectId, revision, { ...document, library })
    if (!saved.ok) throw new Error('构造同名角色时资产库已变化')
    load('dramaAssets/analysisEvents').notifyAnalysisCardsPublished(projectId)
    return { original, pending }
  }
}

export async function verifyCanvasAutoCards(app, page, pageErrors) {
  const created = app.waitForEvent('window')
  await page.getByRole('button', { name: '全剧资产库', exact: true }).click()
  const child = await created
  child.on('pageerror', error => pageErrors.push(error.message))
  child.setDefaultTimeout(20000)
  const lib = child.locator('dialog.drama-workspace')
  const read = () => app.evaluate(() => globalThis.readCanvasLibrary())
  await lib.getByRole('heading', { name: '建立全剧资产库', exact: true }).waitFor()
  assert.equal((await read()).revision, 0)
  const { receipt, mode, questions } = await app.evaluate(() => globalThis.submitCanvasBreakdown())
  assert.equal(mode, 'analysis')
  assert.deepEqual(questions, [])
  assert.equal(receipt.status, 'published', JSON.stringify(receipt))
  assert.equal(receipt.added, 1)
  await lib.locator('.drama-card-title .drama-name').filter({ hasText: '车票' }).waitFor()
  const submitted = await read()
  assert.equal(submitted.revision, 1)
  assert.deepEqual(submitted.document.library.assets.map(a => [a.canonicalName, a.prompt]), [['车票', '']])
  assert.deepEqual(submitted.document.generation, {})

  const { original, pending } = await app.evaluate(() => globalThis.seedCanvasIdentityReview())
  const open = lib.getByRole('button', { name: '核对身份', exact: true })
  await open.click()
  const review = lib.getByRole('region', { name: '整理资产身份' })
  assert.equal(await review.getByRole('button', { name: '合并到原卡' }).isDisabled(), true)
  await review.getByRole('button', { name: '保留为独立卡' }).click()
  await review.getByText('已保留独立卡。', { exact: true }).waitFor()
  await review.getByRole('button', { name: '关闭', exact: true }).click()
  await review.waitFor({ state: 'hidden' })
  assert.equal(await open.count(), 0)
  const { library } = (await read()).document
  assert.deepEqual(library.identityRules, [{ kind: 'separate', sourceId: pending.id, targetId: original.id }])
  assert.deepEqual(library.assets.find(a => a.id === original.id), original)
  delete pending.identityReview
  assert.deepEqual(library.assets.find(a => a.id === pending.id), pending)
  assert.deepEqual(await app.evaluate(() => globalThis.manualAssetCalls ?? []), [])
  console.log('Verified automatic library refresh, a pending identity kept separate, unchanged original and no generation calls.')
}
