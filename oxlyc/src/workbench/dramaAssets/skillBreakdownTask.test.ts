import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LibrarySession } from './librarySession'
import { studioSubject } from '../../../electron/shared/drama/studioPrompt'
import { requestSkillWorkDraft } from './skillAssistant'
import { getSkillBreakdownTask, SkillBreakdownTask, type SavedRun, type SkillBreakdownInput } from './skillBreakdownTask'

const desktop = vi.hoisted(() => ({
  listExecutionApis: vi.fn(),
  runExecutionApi: vi.fn(),
  beginDraft: vi.fn(async (project: string, _revision: number) => project + '-lease'),
  saveDraft: vi.fn(async (_project: string, revision: number, _draft: SavedRun) => revision + 1),
  endDraft: vi.fn(async (_project: string, _token: string) => {}),
  bindWritingSkill: vi.fn(async (_project: string, _id: string) => ({
    id: 'writing-bound:' + 'e'.repeat(64),
    name: '水彩资产',
    description: '水彩写词',
    fingerprint: 'e'.repeat(64),
  })),
  skillInfo: vi.fn(async () => ({
    name: 'drama-master-table',
    version: '1.7.1',
    instructions: '拆解',
    sha256: 'test-sha',
    references: [{ path: 'guide', text: '按原文记录' }],
    promptSource: 'builtin',
  })),
  savePromptFile: vi.fn(async (_project: string, _title: string, _markdown: string, _token?: string) => ({ relativePath: 'exports/test/资产提示词.md' })),
  renderSkill: vi.fn(async () => ({ sourceChecked: true, html: '<main>总表</main>' })),
}))
vi.mock('../../desktop/bridge', () => ({ getDesktopBridge: () => ({ dramaAssets: desktop }) }))
vi.mock('./skillAssistant', () => ({ requestSkillWorkDraft: vi.fn() }))
const catalog = vi.hoisted(() => vi.fn())
vi.mock('../api/taskApi', () => ({ mintSpendGrant: vi.fn(async () => 'test-grant') }))
vi.mock('../generationCanvas/runner/catalogTaskActions', () => ({ runCatalogGenerationTask: catalog }))

const script = 'SC01 候车室 夜 内\n钟声响起。'
const second = 'SC02 候车室 夜 内\n钟停在十点。'
function reply(id = '01', quote = '钟声响起。') {
  return JSON.stringify({
    meta: { title: '末班车' },
    roles: [],
    rows: [],
    assets: { 人物资产: [], 场景资产: [], 道具资产: id === '01' ? [['圆钟', '场次 01', '纸上的水彩圆钟']] : [] },
    scene_index: [{ sc: id, scname: '候车室', props: ['圆钟'] }],
    source_check: { [id]: [{ quote, props: ['圆钟'] }] },
  })
}

function input(projectId: string): SkillBreakdownInput {
  return {
    canvasId: 'canvas-one',
    session: new LibrarySession(projectId),
    skillId: 'test-skill',
    preferences: {
      mode: 'native',
      agent: 'codex',
      modelsByAgent: { codex: 'test-model' },
      effortsByAgent: {},
      contextsByAgent: {},
    },
    engine: 'assistant',
    script,
    rules: '',
    supplement: false,
    revision: 0,
    saved: null,
  }
}

describe('project background script breakdown', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(requestSkillWorkDraft).mockReset()
  })

  it('runs the selected connection when two vendors provide the same model', async () => {
    const request = input('two-connections')
    desktop.listExecutionApis.mockResolvedValue(['official', 'team'].map(id =>
      ({ id, label: id, source: 'catalog', available: true, vendorKey: id, modelKey: 'same-model' })))
    const task = new SkillBreakdownTask(request.session.projectId)
    catalog.mockImplementationOnce(async (_node, options) => {
      expect(task.snapshot()).toMatchObject({ phase: 'waiting', saved: { draft: { completed: 0 } } })
      options.onTextProgress(12)
      expect(task.snapshot()).toMatchObject({ phase: 'receiving', replyCharacters: 12, saved: { draft: { completed: 0 } } })
      return { text: reply() }
    })
    const phases = new Set<string>()
    const stop = task.subscribe(() => { phases.add(task.snapshot().phase!) })
    await task.start({ ...request, execution: { kind: 'api', id: 'team', label: '团队连接' } })
    stop()
    expect([...phases]).toEqual(['preparing', 'waiting', 'receiving', 'checking', 'saving', 'validating'])
    expect(task.snapshot()).toMatchObject({ status: 'preview', preview: { promptFile: { relativePath: 'exports/test/资产提示词.md' } }, saved: { execution: { id: 'team' } } })
    expect(desktop.savePromptFile).toHaveBeenCalledWith('two-connections', '末班车',
      expect.stringMatching(/电影剧照。.*"纸上的水彩圆钟".*纯灰色空间.*--ar 16:9 --v 9/), 'two-connections-lease')
    expect(catalog).toHaveBeenCalledWith(expect.objectContaining({ meta: expect.objectContaining({
      modelVendor: 'team', modelKey: 'same-model',
    }) }), expect.anything())
    expect(requestSkillWorkDraft).not.toHaveBeenCalled()
  })

  it('resumes on the same project-scoped API after the canvas assistant changes', async () => {
    const request = input('project-role')
    request.script += '\n\n' + second
    const execution = { kind: 'api', id: 'director-model-a', label: '导演 · A' } as const
    desktop.listExecutionApis.mockResolvedValue([{ id: execution.id, label: execution.label, source: 'role', available: true }])
    desktop.runExecutionApi.mockResolvedValueOnce(reply()).mockResolvedValueOnce(reply('02', '钟停在十点。'))
    const task = new SkillBreakdownTask(request.session.projectId)
    const unsubscribe = task.subscribe(() => { if (task.snapshot().saved?.draft.completed === 1) task.pause() })
    await task.start({ ...request, execution })
    unsubscribe()
    const checkpoint = task.snapshot()
    expect(checkpoint.status).toBe('paused')
    await task.start({ ...request, saved: checkpoint.saved, revision: checkpoint.revision,
      preferences: { ...request.preferences, agent: 'minimax' } })
    expect(task.snapshot().status).toBe('preview')
    expect(desktop.runExecutionApi.mock.calls.map(([project, lease, id]) => [project, lease, id])).toEqual(
      Array(2).fill(['project-role', 'project-role-lease', execution.id]))
    expect(desktop.runExecutionApi.mock.calls[1][3]).toContain('钟停在十点。')
    expect(requestSkillWorkDraft).not.toHaveBeenCalled()
  })

  it('reports a removed connection without sending the script to another model', async () => {
    const request = input('removed-api')
    desktop.listExecutionApis.mockResolvedValue([])
    const task = new SkillBreakdownTask(request.session.projectId)
    await task.start({ ...request, execution: { kind: 'api', id: 'old', label: '已删除连接' } })
    expect(task.snapshot()).toMatchObject({ status: 'error', error: expect.stringContaining('不可用'),
      saved: { draft: { script: request.script, completed: 0 } } })
    expect(catalog).not.toHaveBeenCalled()
    expect(desktop.runExecutionApi).not.toHaveBeenCalled()
    expect(requestSkillWorkDraft).not.toHaveBeenCalled()
  })

  it('reopens the saved third asset after a disconnected writer and leaves the first two and both scenes intact', async () => {
    const request = input('per-asset-restore')
    request.script += '\n\n' + second
    const names = ['圆钟', '车票', '钥匙', '收据']
    const first = JSON.parse(reply())
    first.assets.道具资产 = names.map((name, index) => [name, '场次 01', index === 0 ? '保留本段已返回的圆钟成品' : ''])
    first.scene_index[0].props = first.source_check['01'][0].props = names
    const send = vi.mocked(requestSkillWorkDraft)
    send.mockResolvedValueOnce(JSON.stringify(first)).mockResolvedValueOnce(reply('02', '钟停在十点。'))
      .mockResolvedValueOnce('发黄的旧车票').mockRejectedValueOnce(new Error('连接中断'))
    const job = new SkillBreakdownTask(request.session.projectId)
    await job.start(request)
    const { revision, saved } = job.snapshot()
    expect(send.mock.calls[0][0].prompt).toContain('changes 必须写明')
    expect(send.mock.calls[0][0].prompt).toContain('edit_prompt 留空')
    expect(job.snapshot()).toMatchObject({ status: 'error', saved: { draft: {
      completed: 2, assetWriting: { total: 4, completed: 2, currentName: '钥匙' },
    } } })
    expect(desktop.saveDraft.mock.calls.map(([, , run]) => run.draft.assetWriting?.completed)).toContain(1)
    const table = (run: SavedRun) => (run.draft.raw!.assets as typeof first.assets).道具资产.map((row: string[]) => row[2])
    expect(table(saved!).map(studioSubject)).toEqual(['保留本段已返回的圆钟成品', '发黄的旧车票', '', ''])
    const thirdThread = send.mock.calls.at(-1)![0].threadId
    send.mockClear().mockResolvedValueOnce('磨损的黄铜钥匙').mockResolvedValueOnce('褪色的收据')
    const reopened = new SkillBreakdownTask(request.session.projectId)
    await reopened.start({ ...request, revision, saved: structuredClone(saved) })
    expect(reopened.snapshot()).toMatchObject({ status: 'preview', saved: { draft: { assetWriting: { total: 4, completed: 4 } } } })
    expect(table(reopened.snapshot().saved!).slice(0, 2)).toEqual(table(saved!).slice(0, 2))
    expect(table(reopened.snapshot().saved!).map(studioSubject)).toEqual(['保留本段已返回的圆钟成品', '发黄的旧车票', '磨损的黄铜钥匙', '褪色的收据'])
    expect(send).toHaveBeenCalledTimes(2)
    const [third, fourth] = send.mock.calls.map(([call]) => call)
    expect(third).toMatchObject({ threadId: thirdThread, prompt: expect.stringContaining('"name":"钥匙"'), writingSkillName: expect.any(String) })
    expect(fourth.prompt).toContain('"name":"收据"')
    expect(fourth.threadId).not.toBe(thirdThread)
  })

  it('keeps the job after the panel unsubscribes, isolates projects and rejects duplicate starts', async () => {
    const request = input('detached-project')
    const task = getSkillBreakdownTask(request.session.projectId)
    const other = getSkillBreakdownTask('next-project')
    const updateLibrary = vi.spyOn(request.session, 'update')
    const notify = vi.fn()
    const unsubscribe = task.subscribe(notify)
    let resolve!: (raw: string) => void
    let markStarted!: () => void
    const started = new Promise<void>((accept) => { markStarted = accept })
    vi.mocked(requestSkillWorkDraft).mockImplementation(async (options) => {
      options.onStatus('生成中')
      markStarted()
      return new Promise<string>((accept) => {
        resolve = accept
      })
    })
    const job = task.start(request)
    unsubscribe()
    notify.mockClear()
    // Simulate the canvas settings changing while the original project's renderer remains open.
    request.preferences.modelsByAgent.codex = 'other-model'
    await task.start(request)
    task.clear()
    await Promise.race([started, job])
    expect(task.snapshot().progress).toBe('生成中')
    expect(requestSkillWorkDraft).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        projectId: 'detached-project',
        canvasId: 'canvas-one',
        preferences: expect.objectContaining({ modelsByAgent: { codex: 'test-model' } }),
      }),
    )
    expect(other.snapshot().status).toBe('idle')
    resolve(reply())
    await job
    const reopened = getSkillBreakdownTask('detached-project').snapshot()
    expect(reopened).toMatchObject({
      status: 'preview',
      preview: { source: { script, html: '<main>总表</main>' } },
      saved: { engine: 'assistant', draft: { completed: 1 } },
      revision: 3,
    })
    expect(desktop.endDraft).toHaveBeenCalledWith('detached-project', 'detached-project-lease')
    const preview = reopened.preview!
    const reviewedLibrary = {
      ...preview.library,
      assets: preview.library.assets.map((asset) => ({ ...asset, prompt: '已确认的圆钟提示词' })),
    }
    task.review({ ...preview, library: reviewedLibrary })
    expect(getSkillBreakdownTask('detached-project').snapshot().preview?.library).toBe(reviewedLibrary)
    expect(updateLibrary).not.toHaveBeenCalled()
    expect(notify).not.toHaveBeenCalled()
    task.clear()
    expect(task.snapshot()).toMatchObject({ status: 'idle', saved: null })
  })

  it('pauses at an accepted checkpoint and resumes only the remaining scene', async () => {
    const request = input('paused-project')
    request.script += '\n\n' + second
    const task = getSkillBreakdownTask(request.session.projectId)
    vi.mocked(requestSkillWorkDraft).mockResolvedValueOnce(reply()).mockResolvedValueOnce(reply('02', '钟停在十点。'))
    const unsubscribe = task.subscribe(() => {
      if (task.snapshot().saved?.draft.completed === 1) task.pause()
    })
    await task.start(request)
    unsubscribe()
    const checkpoint = task.snapshot()
    expect(checkpoint).toMatchObject({ status: 'paused', revision: 2, saved: { draft: { completed: 1 } } })
    expect(requestSkillWorkDraft).toHaveBeenCalledTimes(1)
    expect(desktop.endDraft).toHaveBeenCalledTimes(1)
    await task.start({ ...request, canvasId: 'canvas-two', saved: checkpoint.saved, revision: checkpoint.revision })
    expect(task.snapshot()).toMatchObject({ status: 'preview', revision: 4, saved: { draft: { completed: 2 } } })
    expect(desktop.beginDraft).toHaveBeenLastCalledWith('paused-project', 2)
    expect(requestSkillWorkDraft).toHaveBeenCalledTimes(2)
    expect(vi.mocked(requestSkillWorkDraft).mock.calls[1][0].prompt).toContain('钟停在十点。')
    expect(vi.mocked(requestSkillWorkDraft).mock.calls[1][0].canvasId).toBe('canvas-one')
    expect(desktop.endDraft).toHaveBeenCalledTimes(2)
  })

  it('reopens a rejected native turn from disk and sends only the correction before advancing', async () => {
    const request = input('retry-conversation')
    request.script += '\n\n' + second
    const send = vi.mocked(requestSkillWorkDraft)
    send.mockResolvedValueOnce('{"incomplete"').mockResolvedValueOnce(reply()).mockResolvedValueOnce(reply('02', '钟停在十点。'))
    const original = new SkillBreakdownTask(request.session.projectId)
    await original.start(request)
    const { saved, revision, status } = original.snapshot()
    const first = send.mock.calls[0][0]
    expect(status).toBe('error')
    expect(saved?.segmentChat).toEqual({ unit: 0, threadId: first.threadId })
    expect(first.threadId).toMatch(/^drama-draft-/)
    const reopened = new SkillBreakdownTask(request.session.projectId)
    await reopened.start({ ...request, saved: structuredClone(saved), revision, regenerateRejected: true })
    const [, [retry], [next]] = send.mock.calls
    expect(retry.threadId).toBe(first.threadId)
    expect(retry.prompt).toContain('未能识别唯一完整的工作稿 JSON')
    expect(retry.prompt).not.toContain('本段原文（')
    expect(next.threadId).not.toBe(first.threadId)
    expect(next.prompt).toContain('钟停在十点。')
    expect(reopened.snapshot()).toMatchObject({ status: 'preview', saved: { draft: { completed: 2 } } })
    expect(reopened.snapshot().saved?.segmentChat).toBeUndefined()
  })

  it('retains the completed work when validation fails and can validate again without a model call', async () => {
    const request = input('validation-project')
    const task = getSkillBreakdownTask(request.session.projectId)
    vi.mocked(requestSkillWorkDraft).mockResolvedValueOnce(reply())
    desktop.renderSkill.mockRejectedValueOnce(new Error('总表校核失败'))
    await task.start(request)
    const checkpoint = task.snapshot()
    expect(checkpoint).toMatchObject({ status: 'error', error: '总表校核失败', saved: { draft: { completed: 1 } } })
    expect(desktop.endDraft).toHaveBeenCalledTimes(1)
    await task.start({ ...request, saved: checkpoint.saved, revision: checkpoint.revision })
    expect(task.snapshot().status).toBe('preview')
    expect(requestSkillWorkDraft).toHaveBeenCalledTimes(1)
    expect(desktop.endDraft).toHaveBeenCalledTimes(2)
  })

  it('upgrades a checkpoint without a chat ID before retrying only its unfinished unit', async () => {
    const request = input('older-checkpoint')
    request.script += '\n\n' + second
    const send = vi.mocked(requestSkillWorkDraft)
    send.mockResolvedValueOnce(reply()).mockRejectedValueOnce(new Error('连接中断'))
    const original = new SkillBreakdownTask(request.session.projectId)
    await original.start(request)
    const { saved, revision } = original.snapshot()
    const legacy = structuredClone(saved!)
    delete legacy.segmentChat
    delete legacy.execution
    const reopened = new SkillBreakdownTask(request.session.projectId)
    send.mockImplementationOnce(async ({ threadId, prompt }) => {
      expect(reopened.snapshot().saved?.segmentChat).toEqual({ unit: 1, threadId })
      expect(prompt).toContain(second)
      return reply('02', '钟停在十点。')
    })
    await reopened.start({ ...request, saved: legacy, revision })
    expect(reopened.snapshot().status).toBe('preview')
    expect(send).toHaveBeenCalledTimes(3)
  })

  it('restores the same writing Skill and references from disk in a fresh renderer', async () => {
    const request = input('restore-writing-skill')
    request.promptSkillId = 'user:watercolor'
    request.script += '\n\n' + second
    const original = new SkillBreakdownTask(request.session.projectId)
    const unsubscribe = original.subscribe(() => {
      if (original.snapshot().saved?.draft.completed === 1) original.pause()
    })
    vi.mocked(requestSkillWorkDraft).mockResolvedValueOnce(reply()).mockResolvedValueOnce(reply('02', '钟停在十点。'))
    await original.start(request)
    unsubscribe()
    const { saved, revision } = original.snapshot()
    expect(saved).toMatchObject({ promptSkillId: request.promptSkillId, draft: { completed: 1 } })

    const reopened = new SkillBreakdownTask(request.session.projectId)
    await reopened.start({ ...input(request.session.projectId), saved: structuredClone(saved), revision })

    expect(desktop.bindWritingSkill.mock.calls).toEqual([[request.session.projectId, request.promptSkillId, undefined, 'restore-writing-skill-lease']])
    const resumed = vi.mocked(requestSkillWorkDraft).mock.calls[1][0]
    expect(resumed.boundSkill).toEqual(saved?.writingSnapshot?.bound)
    expect(resumed.boundSkill?.id).toBe('writing-bound:' + 'e'.repeat(64))
    expect(saved?.draft.promptRules).toBe('')
    expect(resumed.attachments).toBeUndefined()
    expect(reopened.snapshot()).toMatchObject({
      status: 'preview',
      input: { promptSkillId: request.promptSkillId },
      preview: { source: { promptSkillId: request.promptSkillId, promptSource: '水彩资产' } },
    })
  })

  it('keeps the selected catalog engine and checkpoints the in-flight paid segment before pausing', async () => {
    const request = input('catalog-project')
    request.model = { vendor: 'test-vendor', value: 'test-engine', label: 'test-model' }
    request.engine = request.model.value
    const task = getSkillBreakdownTask(request.session.projectId)
    let finish!: (response: { text: string }) => void
    let markStarted!: () => void
    const started = new Promise<void>((accept) => { markStarted = accept })
    catalog.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
          markStarted()
        }),
    )
    const job = task.start(request)
    await Promise.race([started, job])
    expect(catalog).toHaveBeenCalledOnce()
    expect(task.snapshot()).toMatchObject({ engine: 'test-engine', saved: { engine: 'test-engine' } })
    expect(catalog).toHaveBeenCalledWith(
      expect.objectContaining({
        meta: expect.objectContaining({ modelKey: 'test-engine', modelVendor: 'test-vendor' }),
      }),
      expect.objectContaining({ origin: expect.objectContaining({ projectId: 'catalog-project' }) }),
    )
    task.pause()
    expect(task.snapshot().status).toBe('pausing')
    finish({ text: reply() })
    await job
    const checkpoint = task.snapshot()
    expect(checkpoint).toMatchObject({ status: 'paused', saved: { engine: 'test-engine', draft: { completed: 1 } } })
    await task.start({ ...request, saved: checkpoint.saved, revision: checkpoint.revision })
    expect(task.snapshot()).toMatchObject({ status: 'preview', engine: 'test-engine' })
    expect(catalog).toHaveBeenCalledOnce()
    expect(requestSkillWorkDraft).not.toHaveBeenCalled()
  })
})
