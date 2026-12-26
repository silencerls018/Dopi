import { afterEach, expect, it, vi } from 'vitest'
vi.mock('./security', () => ({ readToken: () => 'test-only-secret' }))
import { canvasScopeToken, canvasTurnScopeToken, verifyCanvasScopeToken, scopedCanvasParams, beginCanvasAssistantTurn, assertCanvasAssistantTurn, observeCanvasAssistantCall, askCanvasUser, assertCanvasAssistantAction } from './canvasAssistantScope'
import { CANVAS_ASSISTANT_METHODS } from '../shared/canvasAssistant'
import { createMcpProtocol } from './mcpProtocol'
import { assertSelectedCanvasSkill, canvasAssistantAcceptsShotPreview, presentCanvasWritingChoice, resolveCanvasAssistantAttachment } from './canvasAssistantScope'
import { CanvasResourceRejected } from '../shared/canvasOperationRejected'
import * as catalog from './availableModels'
import { shotBlockingChoicesForModel } from '../shared/shotBlockingModelChoice'
import { sanitizeCanvasChatActivities, writingSkillSnapshotLimit } from '../shared/canvasChat'
import { canvasWritingSelection, captureCanvasBreakdown, resolveCanvasRequest, acceptCanvasIntentSteer } from './canvasAssistantScope'
import { DRAMA_ANALYSIS_METHOD } from '../shared/dramaAnalysisTool'

it('derives batch criteria from this user turn, never from proposed tool arguments or another thread', () => {
  const scope = { projectId: 'demo', canvasId: 'c', threadId: 'writing' }
  const other = { ...scope, threadId: 'unfiltered' }
  const release = beginCanvasAssistantTurn({ ...scope, message: '把资产库里没生成的场景和道具的提示词都写出来' })
  const close = beginCanvasAssistantTurn({ ...other, message: '全部重写提示词' })
  const params = scopedCanvasParams(scope, 'drama.rewritePrompts', { action: 'read', missing: 'prompt' })
  try {
    expect(canvasWritingSelection(params)).toEqual({ categories: ['scene', 'prop'], missing: 'image' })
    expect(canvasWritingSelection(scopedCanvasParams(other, 'drama.rewritePrompts', { action: 'read' }))).toBeUndefined()
  } finally { release(); close() }
  expect(() => canvasWritingSelection(params)).toThrow('过期')
})

it('limits a plain breakdown to the library and revokes a queued operation on steering or cancellation', () => {
  const scope = { projectId: 'demo', canvasId: 'c', threadId: 'steering' }
  const release = beginCanvasAssistantTurn({ ...scope, message: '拆资产' })
  const params = scopedCanvasParams(scope, DRAMA_ANALYSIS_METHOD, { action: 'start', canvasIntentCheck: true })
  const turn = captureCanvasBreakdown(params)
  try {
    resolveCanvasRequest({ ...params, userQuote: '拆资产', target: '剧本资产', effects: ['edit', 'generate', 'create'] })
    expect(turn.assertActive).not.toThrow()
    for (const method of ['generate', 'canvas.addNodes', 'canvas.setPrompt', 'drama.rewritePrompts']) {
      expect(() => assertCanvasAssistantAction({ ...params, action: 'submit' }, method)).toThrow('本轮只拆资产')
    }
    acceptCanvasIntentSteer(scope)('先不要入库')
    expect(turn.assertActive).toThrow('过期')
    expect(captureCanvasBreakdown(params).publication.request).toBeUndefined()
  } finally { release() }
  expect(turn.assertActive).toThrow('过期')
})

it('resumes only the interrupted breakdown in this conversation, once', () => {
  const scope = { projectId: 'demo', canvasId: 'c', threadId: 'resuming' }
  const taskId = 'a'.repeat(64)
  const begin = (message: string, threadId = scope.threadId) => {
    const context = { ...scope, threadId }
    const release = beginCanvasAssistantTurn({ ...context, message })
    const params = scopedCanvasParams(context, DRAMA_ANALYSIS_METHOD, {})
    const { publication } = captureCanvasBreakdown(params)
    return { release, publication }
  }
  const first = begin('拆资产')
  const complete = { taskId, status: 'analysis', mode: 'analysis', revision: 2, total: 1, completed: 1 }
  first.publication.delivery('start', { ...complete, status: 'collecting', completed: 0 })
  first.release()
  const foreign = begin('继续', 'another')
  expect(foreign.publication.request).toBeUndefined()
  foreign.release()
  const again = begin('继续')
  expect(again.publication.delivery('submit', { ...complete, taskId: 'b'.repeat(64) })).toBe(false)
  expect(again.publication.delivery('submit', complete)).toBe(true)
  again.publication.delivered()
  again.release()
  const after = begin('继续')
  expect(after.publication.request).toBeUndefined()
  after.release()
})

it('honors an explicit choose-first instruction before an assistant has even shown the model options',()=>{
  const scope={projectId:'p',canvasId:'choose-before-action'}
  const release=beginCanvasAssistantTurn({...scope,message:'给 01B 做站位图，先让我选模型。'})
  try {
    const read=scopedCanvasParams(scope,'models.list',{})
    expect(()=>assertCanvasAssistantAction(read,'models.list')).not.toThrow()
    expect(()=>assertCanvasAssistantAction(read,'canvas.ask')).not.toThrow()
    expect(()=>assertCanvasAssistantAction({...read,request:{action:'list'}},'canvas.scene')).not.toThrow()
    expect(()=>assertCanvasAssistantAction({...read,request:{action:'place'}},'canvas.scene')).toThrow('先选模型')
    expect(()=>assertCanvasAssistantAction(read,'generate')).toThrow('先选模型')
  } finally {release()}
  const resumed=beginCanvasAssistantTurn({...scope,message:'用推荐组合生成，不用先让我选模型。'})
  try { expect(()=>assertCanvasAssistantAction(scopedCanvasParams(scope,'generate',{}),'generate')).not.toThrow() }
  finally {resumed()}
})

afterEach(() => vi.clearAllMocks())

it.each(['提示词重新写', '不是让你生成，是重新写提示词', '改了？'])('does not let a text revision or status question mutate the canvas: %s', message => {
  const scope = { projectId: 'revision', canvasId: 'restroom' }
  const release = beginCanvasAssistantTurn({ ...scope, message })
  try {
    const params = scopedCanvasParams(scope, 'canvas.read', {})
    for (const method of ['canvas.read', 'canvas.ask']) expect(() => assertCanvasAssistantAction(params, method)).not.toThrow()
    for (const method of ['canvas.setPrompt', 'canvas.addNodes', 'canvas.deleteNodes', 'generate']) {
      expect(() => assertCanvasAssistantAction(params, method)).toThrow()
    }
    expect(() => assertCanvasAssistantAction({ ...params, action: 'submit' }, 'drama.rewritePrompts')).toThrow()
  } finally { release() }
})

it('allows an explicit node text edit without authorizing a render', () => {
  const scope = { projectId: 'revision', canvasId: 'shot' }
  let release = beginCanvasAssistantTurn({ ...scope, message: '请修改这个节点的提示词并写回视频节点' })
  try {
    const params = scopedCanvasParams(scope, 'canvas.setPrompt', {})
    expect(() => assertCanvasAssistantAction(params, 'canvas.setPrompt')).not.toThrow()
    expect(() => assertCanvasAssistantAction(params, 'generate')).toThrow()
  } finally { release() }
  release = beginCanvasAssistantTurn({ ...scope, message: '按新的提示词重新生成一张图' })
  try {
    expect(() => assertCanvasAssistantAction(scopedCanvasParams(scope, 'generate', {}), 'generate')).not.toThrow()
  } finally { release() }
})
it.each(['workbuddy','hermes','codex'])('binds a formal card write to a verified read, card, language and turn (%s)', async agent => {
  const scope = {projectId:'fixture',canvasId:'lighting',threadId:agent}
  const method = 'drama.rewritePrompts'
  const read = {action:'read_card',assetId:'washroom'}
  const write = {action:'update_card',assetId:'washroom',version:'rev1',edits:{zh:'新词'}}
  const scoped = (args:Record<string,unknown>) => scopedCanvasParams(scope,method,args)
  const guard = (args:Record<string,unknown>) => assertCanvasAssistantAction(scoped(args),method)
  const close = beginCanvasAssistantTurn({...scope,agent,assetFeedback:'cardWrite',assetFeedbackCardId:'washroom',message:'只改中文，写回洗手间资产卡'})
  try {
    expect(() => guard(read)).not.toThrow()
    expect(() => guard({...read,assetId:'kitchen'})).toThrow('assetId')
    expect(() => guard(write)).toThrow('read_card')
    await observeCanvasAssistantCall(scope,method,scoped(read),async()=>({status:'card_ready',assetId:'kitchen',version:'rev1'}))
    expect(() => guard(write)).toThrow('read_card')
    await observeCanvasAssistantCall(scope,method,scoped(read),async()=>({status:'card_ready',assetId:'washroom',version:'rev1'}))
    expect(() => guard(write)).not.toThrow()
    expect(() => guard({...write,assetId:'kitchen'})).toThrow('read_card')
    expect(() => guard({...write,version:'old'})).toThrow('read_card')
    expect(() => guard({...write,edits:{en:'also changed'}})).toThrow('语言')
    expect(() => guard({action:'submit',changes:[{}]})).toThrow()
    for (const op of ['generate','canvas.edit','canvas.setPrompt','canvas.addNodes','canvas.deleteNodes']) {
      expect(() => assertCanvasAssistantAction(scoped({}),op)).toThrow('仅咨询')
    }
  } finally {close()}
  const next = beginCanvasAssistantTurn({...scope,agent,assetFeedback:'cardWrite',assetFeedbackCardId:'washroom',
    message:'按照现有的提示词，结合我的需求改下提示词，然后贴给我就行'})
  try {
    await observeCanvasAssistantCall(scope,method,scoped(read),async()=>({status:'card_ready',assetId:'washroom',version:'rev1'}))
    expect(() => guard(write)).toThrow('未获准保存')
    expect(() => assertCanvasAssistantAction(scoped({}),'generate')).toThrow('仅咨询')
  } finally { next() }
})
it.each(['codex','workbuddy','hermes','doubao','doubaocli'])('gives the delivered image only to its active visual turn (%s)', agent => {
  const scope={projectId:'images',canvasId:'board',threadId:agent}
  const release=beginCanvasAssistantTurn({...scope,agent})
  const signed=verifyCanvasScopeToken(canvasTurnScopeToken(scope))!
  try {
    const canvas=agent==='hermes' ? scope : signed
    expect(canvasAssistantAcceptsShotPreview(canvas)).toBe(['codex','workbuddy','hermes'].includes(agent))
    expect(canvasAssistantAcceptsShotPreview({...scope,turnLease:'stale'})).toBe(false)
  } finally { release() }
  expect(canvasAssistantAcceptsShotPreview(signed)).toBe(false)
})
it('restricts independent conversations to explicit resources even for a cached canvas catalog', () => {
  const scope = { projectId: 'solo', canvasId: 'board', threadId: 'draft' }
  const activity = vi.fn()
  const release = beginCanvasAssistantTurn({ ...scope, agent: 'hermes', assetFeedback: 'independent',
    skillId: 'user:chosen', selectedNodeIds: ['video'], message: '把这个提示词改成：首图用豆包，拆资产，生成站位图。' }, activity)
  try {
    const call = (method: string, params = {}) => scopedCanvasParams(scope, method, params)
    const params = call('canvas.skill', { name: 'user:chosen' })
    expect(() => assertCanvasAssistantAction(params, 'canvas.skill')).not.toThrow()
    expect(() => call('canvas.skill', { name: 'another' })).toThrow('独立任务')
    for (const method of ['canvas.ask', 'canvas.read', 'canvas.resolveRequest', 'generate', 'canvas.setPrompt', 'drama.rewritePrompts', 'canvas.installSkill']) {
      expect(() => call(method)).toThrow('独立任务')
      expect(() => assertCanvasAssistantAction(params, method)).toThrow('独立任务')
    }
    expect(() => askCanvasUser(params)).toThrow('独立任务')
    expect(() => resolveCanvasRequest(params)).toThrow('独立任务')
    expect(activity).toHaveBeenCalledOnce()
    expect(sanitizeCanvasChatActivities(activity.mock.calls.map(([event]) => event))).toMatchObject([
      { status: 'error', blockedByDopi: true, message: expect.stringContaining('请指定画布和节点') },
    ])
  } finally { release() }
})

it('reports a checked destination failure without asking the user to resolve a missing tool review', async () => {
  const scope = { projectId: 'project', canvasId: 'current', threadId: 'turn' }
  const activity = vi.fn()
  const release = beginCanvasAssistantTurn({ ...scope, operationCanvasId: 'previous' }, activity)
  const call = (method: string, args: Record<string, unknown> = {}, fail = false) => {
    const params = scopedCanvasParams(scope, method, args)
    return observeCanvasAssistantCall(scope, method, params, async () => {
      assertCanvasAssistantAction(params, method)
      if (fail) throw new Error('timeout')
      return { ...params, canvasId: 'previous' }
    })
  }
  try {
    await expect(call('canvas.scene', { request: { action: 'list' } })).resolves.toMatchObject({ request: { scene: 'previous' } })
    await expect(call('canvas.scene', { request: { action: 'place', scene: 'previous' } })).rejects.toThrow('请切回上一张再试')
    await expect(call('canvas.read', { targetCanvasId: 'current' })).rejects.toThrow('已拦下')
    await expect(call('canvas.setPrompt', { canvasIntentCheck: true, nodeId: 'old' })).rejects.toThrow('oxlyc_resolve_canvas_request')
    await expect(call('canvas.read', {}, true)).rejects.toThrow('timeout')
    const saved = sanitizeCanvasChatActivities(activity.mock.calls.map(([event]) => event))
    const blocked = saved.filter(a => a.blockedByDopi)
    expect(blocked).toHaveLength(3)
    expect(blocked.at(-1)?.message).toBe('助手尚未核实操作范围，这次操作未执行。')
    expect(blocked.at(-1)?.message).not.toContain('oxlyc_')
    expect(saved.at(-1)?.blockedByDopi).toBeUndefined()
    expect(sanitizeCanvasChatActivities([{ ...saved[1], status: 'done' }])[0].blockedByDopi).toBeUndefined()
  } finally { release() }
})

it.each(['directions', 'prompt', 'inspect'] as const)('keeps asset feedback %s read-only before the first tool call', assetFeedback => {
  const scope = { projectId: 'aesthetic', canvasId: 'scene', assetFeedback }
  const release = beginCanvasAssistantTurn(scope)
  try {
    const params = scopedCanvasParams(scope, 'canvas.read', {})
    for (const method of ['canvas.read', 'canvas.videoAssetCatalog', 'canvas.ask']) expect(() => assertCanvasAssistantAction(params, method)).not.toThrow()
    for (const action of ['read', 'material']) expect(() => assertCanvasAssistantAction({ ...params, action }, 'drama.rewritePrompts')).not.toThrow()
    expect(() => assertCanvasAssistantAction({ ...params, action: 'submit' }, 'drama.rewritePrompts')).toThrow('仅咨询')
    for (const method of ['generate', 'canvas.addNodes', 'canvas.setPrompt', 'canvas.edit']) expect(() => assertCanvasAssistantAction(params, method)).toThrow('仅咨询')
    expect(askCanvasUser({ ...params, question: '哪种气质？', options: [
      { id: 'a', label: '沉静', value: '沉静的眼神' }, { id: 'b', label: '灵动', value: '灵动的眼神' },
    ] }).question.directionCanvasId).toBe('scene')
  } finally { release() }
})
it('limits a drama breakdown turn to reading and leaves regular canvas turns unchanged', () => {
  const scope = { projectId: 'draft-only', canvasId: 'c', threadId: 'drama-draft-12345678-1234-1234-1234-123456789abc' }
  const release = beginCanvasAssistantTurn(scope)
  try {
    const params = scopedCanvasParams(scope, 'canvas.read', {})
    expect(() => assertCanvasAssistantAction(params, 'canvas.skill')).not.toThrow()
    expect(() => assertCanvasAssistantAction(params, 'canvas.attachment')).not.toThrow()
    for (const method of ['generate', 'canvas.edit', 'canvas.addAssetGroups', 'canvas.installSkill']) {
      expect(() => assertCanvasAssistantAction(params, method)).toThrow('工作稿')
    }
  } finally { release() }
  const ordinary = { ...scope, threadId: 'ordinary-chat' }
  const releaseOrdinary = beginCanvasAssistantTurn(ordinary)
  try { expect(() => assertCanvasAssistantAction(scopedCanvasParams(ordinary, 'generate', {}), 'generate')).not.toThrow() }
  finally { releaseOrdinary() }
})
it('keeps concurrent threads on one canvas independently authorized, observable and cancellable', async () => {
  const shared = { projectId: 'parallel', canvasId: 'board' }
  const first = { ...shared, threadId: 'a', agent: 'codex', assetFeedback: 'inspect' as const }
  const second = { ...shared, threadId: 'b', agent: 'hermes' }
  const firstActivity = vi.fn(), secondActivity = vi.fn()
  const endFirst = beginCanvasAssistantTurn(first, firstActivity)
  const endSecond = beginCanvasAssistantTurn(second, secondActivity)
  try {
    expect(() => beginCanvasAssistantTurn(first)).toThrow('上一条消息')
    expect(() => scopedCanvasParams(shared, 'canvas.edit', {})).toThrow('没有执行')
    const firstScope = verifyCanvasScopeToken(canvasTurnScopeToken(first))!
    const secondScope = verifyCanvasScopeToken(canvasScopeToken({ ...second, attachmentReader: 'hermes' }))!
    const firstCall = scopedCanvasParams(firstScope, 'canvas.read', {})
    const secondCall = scopedCanvasParams(secondScope, 'canvas.edit', { canvasAssistantLease: firstCall.canvasAssistantLease })
    expect(() => assertCanvasAssistantAction(firstCall, 'canvas.edit')).toThrow('仅咨询')
    expect(() => assertCanvasAssistantAction(secondCall, 'canvas.edit')).not.toThrow()
    await expect(observeCanvasAssistantCall(firstScope, 'canvas.edit', secondCall, async () => ({}))).rejects.toThrow('当前对话')
    endFirst()
    expect(() => assertCanvasAssistantTurn(firstCall)).toThrow('过期')
    expect(() => scopedCanvasParams(firstScope, 'canvas.read', {})).toThrow('没有执行')
    await observeCanvasAssistantCall(secondScope, 'canvas.edit', secondCall, async () => ({ changed: true }))
    expect(firstActivity).not.toHaveBeenCalled()
    expect(secondActivity.mock.calls.map(([event]) => event.status)).toEqual(['running', 'done'])
  } finally { endFirst(); endSecond() }
})
it('shows a persisted choice question and blocks further mutations until the next user turn', async () => {
  const scope = { projectId: 'question-project', canvasId: 'c' }, events = vi.fn()
  const release = beginCanvasAssistantTurn(scope, events)
  try {
    const params = scopedCanvasParams(scope, 'canvas.ask', { question: '使用 V8.2 吗？', options: [
      { id: 'yes', label: '是，V8.2', value: '使用 libtv-live / mj-v8.2' }, { id: 'no', label: '不是', value: '不是，我会补充' },
    ] })
    const result = await observeCanvasAssistantCall(scope, 'canvas.ask', params, async () => askCanvasUser(params))
    expect(result.status).toBe('awaiting_user')
    expect(events.mock.calls.at(-1)?.[0]).toMatchObject({ kind: 'question', status: 'done', question: { prompt: '使用 V8.2 吗？', options: expect.any(Array) } })
    for (const method of ['generate', 'canvas.edit', 'canvas.deleteNodes']) expect(() => assertCanvasAssistantAction(params, method)).toThrow('等待用户回答')
    expect(() => assertCanvasAssistantAction(params, 'canvas.read')).not.toThrow()
  } finally { release() }
  const next = beginCanvasAssistantTurn(scope)
  try { expect(() => assertCanvasAssistantAction(scopedCanvasParams(scope, 'generate', {}), 'generate')).not.toThrow() } finally { next() }
})

it.each(['drama.analysis', 'drama.rewritePrompts'])('displays the actual library writers before continuing %s', async method => {
  const scope = { projectId: 'writing-project', canvasId: 'c' }, events = vi.fn()
  const release = beginCanvasAssistantTurn({ ...scope, ...(method === 'drama.rewritePrompts' && { assetFeedback: 'prompt' as const }) }, events)
  const result = { status: 'writing_skill_required', projectDefault: 'dir:b', hasWritingSelection: true, choices: [
    { id: 'dir:a', name: '写实', fileName: '电影.md' }, { id: 'dir:b', name: '写实', fileName: '电视.md' },
    { id: '', name: '按总表规则写词' },
  ] }
  try {
    const params = scopedCanvasParams(scope, method, {})
    const receipt = await observeCanvasAssistantCall(scope, method, params, async () => presentCanvasWritingChoice(params, method, result))
    expect(receipt).toMatchObject({ status: 'writing_skill_required', choices: result.choices, question: { prompt: expect.stringContaining('全剧资产') } })
    const activity = events.mock.lastCall?.[0]
    expect(activity).toMatchObject({ kind: 'question', status: 'done' })
    expect(activity.question).not.toHaveProperty('directionCanvasId')
    expect(activity.question.options).toEqual([
      expect.objectContaining({ label: '写实 · 1', source: '写词目录', fileName: '电影.md', value: expect.stringContaining('promptSkill="dir:a"') }),
      expect.objectContaining({ label: '写实 · 2', source: '写词目录', fileName: '电视.md', projectDefault: true, value: expect.stringContaining('promptSkill="dir:b"') }),
      expect.objectContaining({ value: expect.stringContaining('promptSkill=""') }),
      ...(method === 'drama.analysis' ? [expect.objectContaining({ id: 'analysis' })] : []),
    ])
    expect(() => assertCanvasAssistantAction({ ...params, action: 'submit' }, method)).toThrow('等待用户回答')
    expect(() => assertCanvasAssistantAction({ ...params, action: 'read' }, 'drama.rewritePrompts')).toThrow('等待用户回答')
    expect(() => assertCanvasAssistantAction(params, 'canvas.ask')).toThrow('等待用户回答')
    expect(presentCanvasWritingChoice(params, method, result)).toMatchObject({ alreadyAsked: true })
  } finally { release() }
})

it.each(['drama.analysis', 'drama.rewritePrompts'])('keeps long writer catalogs actionable across receipt and history for %s', async method => {
  const scope = { projectId: 'writing-project', canvasId: 'c' }, events = vi.fn()
  const release = beginCanvasAssistantTurn(scope, events)
  try {
    const choices = Array.from({ length: 11 }, (_, index) => ({
      id: 'user:' + crypto.randomUUID(), name: 'Skill ' + index,
      displayName: index === 8 || index === 10 ? '同名规则' : '规则 ' + index, source: '画布技能库',
    }))
    choices.push({ id: '', name: '按总表规则写词', displayName: '', source: '总表' })
    const params = scopedCanvasParams(scope, method, {})
    const sourceDocument = { attachmentId: 'doc', title: '剧本.docx' }
    const receipt = await observeCanvasAssistantCall(scope, method, params, async () => presentCanvasWritingChoice(params, method, {
      status: 'writing_skill_required', choices, projectDefault: choices[10].id, hasWritingSelection: true,
      guide: '请列出全剧资产库当前可用的写词选项', sourceDocument,
    }))
    expect(receipt).toMatchObject({ sourceDocument, guide: expect.stringContaining('新一轮文档清单') })
    expect(receipt).not.toMatchObject({ guide: expect.stringContaining('请列出') })
    const [activity] = sanitizeCanvasChatActivities(JSON.parse(JSON.stringify([events.mock.lastCall?.[0]])))
    expect(activity).toMatchObject({ kind: 'question', question: { writingSkillPicker: true, originCanvasId: 'c' } })
    const { options } = activity.question!
    expect(options).toHaveLength(method === 'drama.analysis' ? 13 : 12)
    expect(new Set(options.map(option => option.label)).size).toBe(options.length)
    expect(activity.question?.sourceTitle).toBe('剧本.docx')
    expect(options[8]).toMatchObject({ label: '同名规则 · 1', source: '画布技能库' })
    expect(options[10]).toMatchObject({ label: '同名规则 · 2', source: '画布技能库', projectDefault: true })
    expect(options.filter(option => option.projectDefault)).toHaveLength(1)
    expect(options[10].value).toContain(JSON.stringify(choices[10].id))
    expect(options[11].value).toContain('promptSkill=""')
    expect(options.at(-1)?.id).toBe(method === 'drama.analysis' ? 'analysis' : 'writer-11')
    expect(() => assertCanvasAssistantAction(params, 'generate')).toThrow('等待用户回答')
  } finally { release() }
})

it('does not allow a model to upgrade a normal question to a host writing card', () => {
  const scope = { projectId: 'writing-project', canvasId: 'c' }
  const release = beginCanvasAssistantTurn(scope, vi.fn())
  try {
    const options = Array.from({ length: 7 }, (_, index) => ({
      id: 'writer-' + index, label: '规则 ' + index, value: '本次全剧资产写词使用 promptSkill="user:' + index + '"。',
      source: '画布技能库', projectDefault: true,
    }))
    const params = scopedCanvasParams(scope, 'canvas.ask', { writingSkillPicker: true, question: '随便选一个', options })
    expect(() => askCanvasUser(params)).toThrow('2–6')
    const { question } = askCanvasUser({ ...params, options: options.slice(0, 2) })
    expect(question.writingSkillPicker).toBeUndefined()
    expect(question.options[0]).not.toHaveProperty('projectDefault')
  } finally { release() }
})

it('lets users confirm the remaining table rule when a saved writer is gone', () => {
  const scope = { projectId: 'writing-project', canvasId: 'c' }, method = 'drama.rewritePrompts'
  const release = beginCanvasAssistantTurn(scope, vi.fn())
  try {
    const result = { status: 'writing_skill_required', projectDefault: null, choices: [{ id: '', name: '按总表规则写词' }] }
    const response = presentCanvasWritingChoice(scopedCanvasParams(scope, method, {}), method, result)
    expect(response).toMatchObject({ question: { options: [{ id: 'writer-0', value: expect.stringContaining('promptSkill=""') }] } })
  } finally { release() }
})

it.each([[writingSkillSnapshotLimit + 1, true], [12, false]] as const)('returns every option for a text choice with %i entries and canvas events %s', (count, hasEvents) => {
  const scope = { projectId: 'writing-project', canvasId: 'c' }, method = 'drama.rewritePrompts'
  const release = beginCanvasAssistantTurn(scope, hasEvents ? vi.fn() : undefined)
  try {
    const choices = Array.from({ length: count }, (_, i) => ({ id: String(i), name: 'Skill ' + i }))
    const response = presentCanvasWritingChoice(scopedCanvasParams(scope, method, {}), method, { status: 'writing_skill_required', choices })
    expect(response).toMatchObject({ choices, instruction: expect.stringContaining('聊天中列出') })
    expect(response).not.toHaveProperty('question')
  } finally { release() }
})

it('lets a user keep the first-shot model and pick only the edit model before any shot is placed', async () => {
  const scope = { projectId:'model-choice',canvasId:'scene' }, events = vi.fn()
  const model = { vendor:'fixture',vendorName:'已连接平台',modelKey:'edit',kind:'image' as const,label:'编辑模型',imageTaskKinds:['image_edit' as const] }
  const choices = shotBlockingChoicesForModel(model)
  const inventory = vi.spyOn(catalog,'listAvailableModels').mockReturnValue([{...model,shotBlockingChoices:choices}])
  const release = beginCanvasAssistantTurn(scope,events)
  const options = [
    {id:'recommended',label:'沿用 6home · Nano Banana Pro',value:'保留首图 sixhome/gpt-image-2.5-sunburst，垫图用 sixhome/gemini-3.0'},
    {id:'alternate',label:'改用测试供应商 · 图像编辑',value:'保留首图 sixhome/gpt-image-2.5-sunburst，垫图用 fixture/edit'},
  ]
  try {
    const params = scopedCanvasParams(scope,'canvas.ask',{question:'首图已选好了。换位时用哪个模型垫前图？',options})
    const response = await observeCanvasAssistantCall(scope,'canvas.ask',params,async()=>askCanvasUser(params))
    expect(response).toMatchObject({status:'awaiting_user',question:{options:[
      {label:'已连接平台 · 编辑模型',value:choices.edit},{id:'later'},
    ]}})
    expect(events.mock.calls.at(-1)?.[0]?.question.options).toEqual(response.question.options)
    for(const method of ['canvas.scene','generate']) expect(()=>assertCanvasAssistantAction(params,method)).toThrow('等待用户回答')
    expect(()=>assertCanvasAssistantAction(params,'models.list')).not.toThrow()
  } finally { release(); inventory.mockRestore() }
})
it('opens all connected models on new and legacy questions and leaves ordinary choices alone', () => {
  const models = Array.from({length: 7}, (_, index) => {
    const model = {vendor:'studio',vendorName:'Studio',modelKey:'image-'+index,label:'Image '+index,kind:'image' as const,imageTaskKinds:['text_to_image' as const]}
    return {...model,shotBlockingChoices:shotBlockingChoicesForModel(model)}
  })
  const inventory = vi.spyOn(catalog,'listAvailableModels').mockReturnValue(models)
  const scope = {projectId:'p',canvasId:'many-shot-models'}
  const options = [{id:'wide',label:'横图',value:'横图'},{id:'tall',label:'竖图',value:'竖图'}]
  const ask = (question:string) => askCanvasUser(scopedCanvasParams(scope,'canvas.ask',{question,options})).question
  let finish = beginCanvasAssistantTurn({...scope,message:'请画站位图'})
  try {
    expect(ask('这款模型画横图还是竖图？').options).toEqual(options)
    const first = ask('用哪个生图模型？')
    expect(first.options.map(o=>o.id)).toEqual([...models.map((_,i)=>'model-'+i),'later'])
    expect(first.shotModelPicker).toEqual({phase:'initial'})
    finish()
    finish = beginCanvasAssistantTurn({...scope,message:'关于“'+first.prompt+'”：请继续列出站位首图模型，从第 6 项开始。'})
    expect(ask('继续选择').options).toEqual(first.options)
  } finally { finish(); inventory.mockRestore() }
})

it('keeps user vendor exclusions on later requests for all edit models and refuses untrusted or ordinary oversized choices', async () => {
  const models = Array.from({length: 12}, (_, index) => {
    const vendor = index < 3 ? 'libtv-live' : 'other-api'
    const model = { vendor, vendorName: index < 3 ? 'LibTV' : '其他平台', modelKey: 'model'+index,
      kind: 'image' as const, label: '图'+index, imageTaskKinds: index===3 ? ['text_to_image' as const] : ['image_edit' as const] }
    return {...model, shotBlockingChoices:shotBlockingChoicesForModel(model)}
  })
  const inventory = vi.spyOn(catalog,'listAvailableModels').mockReturnValue(models)
  const scope = {projectId:'model-followup',canvasId:'board',threadId:'chat'}
  const events = vi.fn()
  let finish = beginCanvasAssistantTurn({...scope,message:'给我选垫图改图模型'})
  const ask = (args:Record<string,unknown>) => askCanvasUser(scopedCanvasParams(scope,'canvas.ask',args)).question
  try {
    const fake = { id:'invented',label:'伪模型',value:'生成' }
    expect(() => ask({question:'怎么处理？',options:Array(7).fill(fake)})).toThrow('2–6')
    const first = ask({question:'垫图用哪个模型？',shotModelPicker:{phase:'edit'},options:[fake,{...fake,id:'other'}]})
    expect(first.options).toHaveLength(12)
    expect(first.options).not.toContainEqual(fake)
    for (const message of ['不要libtv的','让我选','直接列出来所有']) {
      finish()
      events.mockClear()
      finish = beginCanvasAssistantTurn({...scope,message},events)
      const question = events.mock.calls[0][0].question
      expect(question).toMatchObject({shotModelCanvasId:'board',shotModelPicker:{phase:'edit',excludeVendors:['libtv-live']}})
      expect(question.options.map((o:{label:string})=>o.label)).toEqual([...models.slice(4).map(m=>'其他平台 · '+m.label),'稍后选择'])
      const params = scopedCanvasParams(scope,'canvas.ask',{question:'让我选'})
      await observeCanvasAssistantCall(scope,'canvas.ask',params,async()=>askCanvasUser(params))
      expect(events).toHaveBeenCalledTimes(1)
      expect(() => assertCanvasAssistantAction(params,'generate')).toThrow('等待用户回答')
    }
    finish()
    finish = beginCanvasAssistantTurn({...scope,message:'改为只看 LibTV'},events)
    expect(events.mock.calls.at(-1)?.[0].question.shotModelPicker).toEqual({phase:'edit',includeVendors:['libtv-live']})
    finish()
    finish = beginCanvasAssistantTurn({...scope,message:'整理画布节点'})
    const empty = ask({question:'重新选择',shotModelPicker:{phase:'edit',includeVendors:['未接入']}})
    expect(empty.options.map(o=>o.id)).toEqual(['later'])
  } finally {finish();inventory.mockRestore()}
})

it('records actual scoped results and isolates display errors from the original transaction', async () => {
  const scope = { projectId: 'observed-project', canvasId: 'c' }, events = vi.fn()
  const release = beginCanvasAssistantTurn(scope, events)
  try {
    const params = scopedCanvasParams(scope, 'canvas.addNodes', { nodes: [{ title: '角色.md' }] })
    const result = { ids: ['actual-id'] }
    expect(await observeCanvasAssistantCall(scope, 'canvas.addNodes', params, async () => result)).toBe(result)
    const [start, done] = events.mock.calls.map(([event]) => event)
    expect(start).toMatchObject({ status: 'running', toolName: 'oxlyc_add_nodes' })
    expect(done).toMatchObject({ id: start.id, status: 'done', references: [{ ...scope, id: 'actual-id', kind: 'node', label: '角色.md' }] })
    events.mockImplementation(() => { throw new Error('renderer closed') })
    expect(await observeCanvasAssistantCall(scope, 'canvas.addNodes', params, async () => result)).toBe(result)
  } finally { release() }
})
it('cancels pending display steps when a lease ends and discards late replies across turns', async () => {
  const scope = { projectId: 'late-project', canvasId: 'c' }, previous = vi.fn(), next = vi.fn()
  const release = beginCanvasAssistantTurn(scope, previous)
  let finish!: (result: { ids: string[] }) => void
  const work = observeCanvasAssistantCall(scope, 'canvas.addNodes', scopedCanvasParams(scope, 'canvas.addNodes', {}),
    () => new Promise<{ ids: string[] }>(resolve => { finish = resolve }))
  release()
  const releaseNext = beginCanvasAssistantTurn(scope, next)
  try {
    finish({ ids: ['late-node'] })
    await work
    expect(previous.mock.calls.map(([activity]) => activity.status)).toEqual(['running', 'cancelled'])
    expect(next).not.toHaveBeenCalled()
  } finally { releaseNext() }
})
it('reports thrown operation failures without retaining command arguments or error payloads', async () => {
  const scope = { projectId: 'failed-project', canvasId: 'c' }, events = vi.fn(), failure = new Error('SECRET URL AND CONTENT')
  const release = beginCanvasAssistantTurn(scope, events)
  try {
    await expect(observeCanvasAssistantCall(scope, 'canvas.edit', scopedCanvasParams(scope, 'canvas.edit', { secret: 'sensitive args' }),
      async () => { throw failure })).rejects.toBe(failure)
    expect(events.mock.calls.map(([activity]) => activity.status)).toEqual(['running', 'error'])
    expect(JSON.stringify(events.mock.calls)).not.toMatch(/SECRET|sensitive/)
  } finally { release() }
})
it.each([undefined, 'user:private-selection'])('keeps the current Skill available only to the recovery handler (%s)', async skillId => {
  const scope = { projectId: 'p', canvasId: 'stale-attachment' }, events = vi.fn()
  const release = beginCanvasAssistantTurn({ ...scope, agent: 'hermes', skillId }, events)
  try {
    const file = scopedCanvasParams(scope, 'canvas.attachment', { attachmentId: 'private-stale-id' })
    const skill = scopedCanvasParams(scope, 'canvas.skill', { name: 'private-other-skill' })
    const read = observeCanvasAssistantCall(scope, 'canvas.attachment', file, async () => resolveCanvasAssistantAttachment(file, 'read'))
    await expect(read).rejects.toBeInstanceOf(CanvasResourceRejected)
    await expect(read).rejects.toMatchObject({ reason: 'attachment_unavailable', selectedSkillId: skillId })
    expect(events.mock.lastCall?.[0]).toMatchObject({ status: 'error', message: skillId
      ? '本轮无法使用该附件。请改用本条消息选中的 Skill，或重新附加文件。' : '本轮无法使用该附件，请重新附加文件。' })
    expect(() => resolveCanvasAssistantAttachment(file)).toThrow('该操作需要本轮用户附加的附件')
    const otherSkill = observeCanvasAssistantCall(scope, 'canvas.skill', skill, async () => assertSelectedCanvasSkill(skill))
    await expect(otherSkill).rejects.toBeInstanceOf(CanvasResourceRejected)
    await expect(otherSkill).rejects.toMatchObject({ reason: 'skill_not_selected', selectedSkillId: skillId })
    expect(events.mock.lastCall?.[0]).toMatchObject({ status: 'error', message: expect.stringContaining(skillId ? '改用本条消息选中的 Skill' : '在 Skill 菜单选择') })
    expect(JSON.stringify(events.mock.calls)).not.toContain('private-')
  } finally { release() }
})

it.each([
  ['ENOENT', '找不到附件文件，请重新附加。'],
  ['EACCES', '无法访问附件，请检查文件权限后重新附加。'],
  ['UNKNOWN', '附件读取失败，请检查文件后重新附加。'],
])('displays a safe hint for a thrown %s attachment error without rewriting the original error', async (code, message) => {
  const scope = { projectId: 'p', canvasId: 'failed-file' }, events = vi.fn()
  const release = beginCanvasAssistantTurn({ ...scope, agent: 'hermes' }, events)
  try {
    const params = scopedCanvasParams(scope, 'canvas.attachment', { attachmentId: 'private-id' })
    const failure = Object.assign(new Error('C:/private-path/private-doc.pdf?token=private-token'), { code })
    await expect(observeCanvasAssistantCall(scope, 'canvas.attachment', params, async () => { throw failure })).rejects.toBe(failure)
    expect(events.mock.lastCall?.[0]).toMatchObject({ status: 'error', message })
    expect(JSON.stringify(events.mock.calls)).not.toContain('private-')
  } finally { release() }
})

it('cannot revive a queued native request after its lease ends and a new turn starts', () => {
  const scope = { projectId: 'native-project', canvasId: 'native-canvas' }
  const release = beginCanvasAssistantTurn(scope)
  const token = canvasTurnScopeToken(scope)
  const signedScope = verifyCanvasScopeToken(token)!
  expect(signedScope.turnLease).toBeTruthy()
  expect(scopedCanvasParams(signedScope, 'canvas.read', {})).toMatchObject({ projectId: scope.projectId })
  release()
  const nextRelease = beginCanvasAssistantTurn(scope)
  try {
    expect(() => scopedCanvasParams(signedScope, 'canvas.read', {})).toThrow('过期')
    expect(canvasTurnScopeToken(scope)).not.toBe(token)
  } finally { nextRelease() }
})
it('binds credentials to the project and canvas; tampering or full capability tokens fail', () => {
  const scope = { projectId: 'project-a', canvasId: 'canvas-one' }, token = canvasScopeToken(scope)
  const release = beginCanvasAssistantTurn(scope)
  expect(verifyCanvasScopeToken(token)).toEqual(scope)
  expect(verifyCanvasScopeToken(token + 'x')).toBeNull()
  expect(verifyCanvasScopeToken('test-only-secret')).toBeNull()
  expect(() => scopedCanvasParams(scope, 'project.create', {})).toThrow('只能')
  expect(() => scopedCanvasParams(scope, 'canvas.edit', { projectId: 'project-b' })).toThrow('其他项目')
  expect(scopedCanvasParams(scope, 'canvas.edit', { expectedCanvasId: 'wrong' })).toMatchObject({ projectId: 'project-a', expectedCanvasId: 'canvas-one' })
  const pending = scopedCanvasParams(scope, 'generate', {})
  release()
  expect(() => assertCanvasAssistantTurn(pending)).toThrow('停止')
  const nextRelease = beginCanvasAssistantTurn(scope)
  expect(() => assertCanvasAssistantTurn(pending)).toThrow('过期')
  nextRelease()
})
it('hides and rejects noncanvas tools and skill resources at the actual MCP protocol', async () => {
  const invoke = vi.fn(async () => ({ ok: true }))
  const protocol = createMcpProtocol({ send: () => {}, invoke, isAppOpen: () => true, allowedMethods: CANVAS_ASSISTANT_METHODS })
  type Response = { result: { tools: Array<{ name: string }>; resources: unknown[] }; error?: unknown }
  const call = (method: string, params = {}): Promise<Response> => new Promise(resolve => {
    protocol.collectResponse(frame => resolve(frame as Response)); protocol.handleIncoming({ jsonrpc: '2.0', id: 1, method, params })
  })
  const listed = await call('tools/list')
  expect(listed.result.tools.map((tool: { name: string }) => tool.name)).toContain('oxlyc_edit_canvas')
  expect(listed.result.tools.map((tool: { name: string }) => tool.name)).not.toContain('oxlyc_crew_work')
  expect((await call('tools/call', { name: 'oxlyc_create_project', arguments: {} })).error).toBeTruthy()
  expect((await call('resources/list')).result.resources).toEqual([])
  expect(invoke).not.toHaveBeenCalled()
})

it('identifies the failed scene in the activity without saving the submitted script line', async () => {
  const scope = { projectId: 'drama-failed', canvasId: 'c' }, events = vi.fn()
  const release = beginCanvasAssistantTurn(scope, events)
  try {
    const method = 'drama.analysis'
    const failure = new Error('原版总表校验失败。[ERROR] 第 1-1 场原文标题找不到：剧本私有正文')
    await expect(observeCanvasAssistantCall(scope, method, scopedCanvasParams(scope, method, {}), async () => { throw failure })).rejects.toBe(failure)
    expect(events.mock.lastCall?.[0]).toMatchObject({ status: 'error', message: '第 1-1 场的标题与剧本原文不一致，本次交稿未通过校验。' })
  } finally { release() }
})
