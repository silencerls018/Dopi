import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProcessOperationInput } from './processOperation'
const mocks = vi.hoisted(() => ({ root: '', scope: 'scope-a', fetch: vi.fn(), run: vi.fn(), models: [] as Record<string, unknown>[] }))
vi.mock('./flovaCli', async original => ({ ...await original<typeof import('./flovaCli')>(), creativeRoot: (p: string) => path.join(mocks.root, p), runFlova: mocks.run }))
vi.mock('./creativeMediaService', () => ({ creativeKeyForScope: () => 'fixture-secret', boundCreativeProject: async () => ({ id: 'remote-a', name: 'Original', url: 'https://flova.tv/project/remote-a' }),
  requireCreativeIdentity: async (_p: string, scope?: string) => { if (scope && scope !== mocks.scope) throw new Error('connection changed'); return mocks.scope } }))
vi.mock('./mediaCliService', () => ({ validProject: (id: string) => { if (!id) throw new Error('project required'); return id } }))
vi.mock('./catalogStore', () => ({ readCatalog: () => ({ models: mocks.models }) }))
vi.mock('../hardenedFetch', () => ({ hardenedFetch: mocks.fetch }))
import { fixedCreativeCapabilities, flovaModel } from './creativeMediaSchema'
import { creativeModelKey, type CreativeProvider } from './creativeMediaContract'
import { startCreativeOperation, queryCreativeOperation, creativeJobViews, confirmSekoPlan } from './creativeMediaJobs'
import { readCreativeJob, saveCreativeJob, type CreativeJob } from './creativeMediaJobStore'
import { parseSkyworkSse, skyworkBody } from './creativeMediaApi'
import { FlovaError } from './flovaCli'

function input(p: CreativeProvider): ProcessOperationInput {
  const model = p === 'flova' ? flovaModel({ key: 'real-key', name: 'Live model' }, 'image', {})! : fixedCreativeCapabilities(p)[0]
  mocks.models = [{ vendorKey: p, modelKey: creativeModelKey(model), enabled: true, meta: { creativeModel: model, creativeScope: 'scope-a' } }]
  return { process: { bin: p, parser: 'creative-media', args: ['create', p] }, projectId: 'project-a',
    context: { model: { modelKey: creativeModelKey(model) }, request: { prompt: 'Requested asset', params: { media_cli_mode: model.modes[0].id } } },
    writeAsset: vi.fn(() => ({ data: { url: `oxlyc-local://asset/project-a/result.${model.kind === 'image' ? 'png' : 'mp4'}` } })) }
}
const wire = (data: unknown) => ({ bytes: Buffer.from(JSON.stringify({ code: 200, data })), contentType: 'application/json' })
async function waitJob(p: CreativeProvider, id: string, predicate: (job: CreativeJob) => boolean) { await vi.waitFor(() => expect(predicate(readCreativeJob(p, id))).toBe(true)); return readCreativeJob(p, id) }
beforeEach(() => {
  vi.clearAllMocks(); mocks.root = fs.mkdtempSync(path.join(os.tmpdir(), 'creative-jobs-')); mocks.scope = 'scope-a'; mocks.models = []
  mocks.fetch.mockImplementation(async (url: string, options) => {
    if (url.endsWith('/plan-tasks')) return wire({ taskId: 'plan-1', taskStatus: 'RUNNING' })
    if (url.endsWith('/plan-tasks/plan-1/status')) return wire({ taskId: 'plan-1', taskStatus: 'OK', result: { docId: 'doc-1', docAvailable: true, steps: [{ step: 'story', stepOutput: 'Full original plan' }], billCtx: { estimatedStoryPoints: 42 } } })
    if (url.endsWith('/story-tasks')) return wire({ taskId: 'story-1', taskStatus: 'RUNNING' })
    if (url.endsWith('/story-tasks/story-1/status')) return wire({ taskId: 'story-1', taskStatus: 'OK', result: { storyWorksUrl: 'https://fixture.invalid/result.mp4' } })
    if (url.includes('/api/sse/image/')) return { bytes: Buffer.from('event: progress\ndata: {"percentage":30}\n\nevent: success\ndata: {"file_url":"https://fixture.invalid/result.png"}\n\n'), contentType: 'text/event-stream' }
    if (url.startsWith('https://fixture.invalid/')) return { bytes: Buffer.from('media'), contentType: url.endsWith('.mp4') ? 'video/mp4' : 'image/png' }
    throw new Error(`Unexpected network ${url} ${options?.method}`)
  })
  mocks.run.mockImplementation(async (args: string[]) => {
    if (args[0] === 'model') return { key: 'real-key', available: true }
    if (args[0] === 'conversation') return { conversation_id: 'conversation-1' }
    if (args[0] === 'run' && args[1] === 'current') return { stream_chat_id: 'stream-1' }
    if (args[0] === 'run' && args[1] === 'status') return { stream_chat_id: 'stream-1', terminal: true }
    if (args[0] === 'run') return { project_id: 'remote-a', conversation_id: 'conversation-1', stream_chat_id: 'stream-1', terminal: true, status: 'completed', pending_actions: [], assistant_messages: [{ artifacts: [{ media_type: 'image', status: 'success', resource_url: 'https://fixture.invalid/result.png' }] }] }
    throw new Error(`Unexpected CLI ${args.join(' ')}`)
  })
})
afterEach(() => { vi.unstubAllEnvs(); fs.rmSync(mocks.root, { recursive: true, force: true }) })
describe('creative media provider contracts', () => {
  it.each(['flova', 'seko', 'skywork'] as const)('%s cannot submit in a no-generation environment', async p => {
    vi.stubEnv('OXLYC_CREATIVE_MEDIA_NO_GENERATION', '1')
    await expect(startCreativeOperation(p, input(p))).rejects.toThrow('禁止')
    expect(mocks.run).not.toHaveBeenCalled(); expect(mocks.fetch).not.toHaveBeenCalled()
  })
  it('holds Seko at the exact reviewed plan, submits once, and imports into the original project', async () => {
    const args = input('seko'), start = await startCreativeOperation('seko', args), id = start.response.submit_id
    await waitJob('seko', id, j => j.stage === 'plan'); args.context.providerMeta = { task_id: id }
    const plans = await creativeJobViews('seko', 'project-a')
    expect(plans[0]).toMatchObject({ canConfirm: true, plan: { docId: 'doc-1', billCtx: { estimatedStoryPoints: 42 } } })
    expect(mocks.fetch.mock.calls.filter(([url, o]) => url.endsWith('/story-tasks') && o.method === 'POST')).toHaveLength(0)
    await expect(confirmSekoPlan('other-project', id, 'scope-a')).rejects.toThrow('当前项目')
    await confirmSekoPlan('project-a', id, 'scope-a')
    await expect(confirmSekoPlan('project-a', id, 'scope-a')).rejects.toThrow('已经提交')
    const job = readCreativeJob('seko', id); job.lastChecked = 0; saveCreativeJob(job)
    const result = await queryCreativeOperation('seko', args)
    expect(result.response.gen_status).toBe('succeeded')
    expect(args.writeAsset).toHaveBeenCalledWith('project-a', expect.any(Buffer), expect.any(String), 'video/mp4', expect.objectContaining({ remoteTaskId: 'story-1' }))
    const posts = mocks.fetch.mock.calls.filter(([, o]) => o?.method === 'POST')
    expect(posts).toHaveLength(2); expect(posts[1][1].body).toEqual({ planDocId: 'doc-1' })
    await queryCreativeOperation('seko', args); expect(args.writeAsset).toHaveBeenCalledTimes(1)
  })
  it('never reoffers Seko confirmation after an unknown story POST outcome', async () => {
    const start = await startCreativeOperation('seko', input('seko')), id = start.response.submit_id
    await waitJob('seko', id, j => j.stage === 'plan'); await creativeJobViews('seko', 'project-a')
    const original = mocks.fetch.getMockImplementation()!
    mocks.fetch.mockImplementation((url, options) => url.endsWith('/story-tasks') ? Promise.reject(new Error('socket closed')) : original(url, options))
    await confirmSekoPlan('project-a', id, 'scope-a')
    const job = readCreativeJob('seko', id); job.lastChecked = 0; saveCreativeJob(job)
    expect((await creativeJobViews('seko', 'project-a'))[0]).toMatchObject({ status: 'uncertain', stage: 'submit-story', canConfirm: false })
    await expect(confirmSekoPlan('project-a', id, 'scope-a')).rejects.toThrow('已经提交')
    expect(mocks.fetch.mock.calls.filter(([url]) => url.endsWith('/story-tasks'))).toHaveLength(1)
  })
  it('uses the Skywork SSE contract, sends no secret with result downloads, and rejects other account/project queries', async () => {
    const args = input('skywork'), start = await startCreativeOperation('skywork', args), id = start.response.submit_id
    await waitJob('skywork', id, j => j.status === 'ready'); args.context.providerMeta = { task_id: id }
    const post = mocks.fetch.mock.calls.find(([url]) => url.includes('/api/sse/'))!
    expect(post[1]).toMatchObject({ method: 'POST', allowRedirect: false, headers: { Authorization: 'Bearer fixture-secret' }, body: { content: 'Requested asset', options: { resolution: '2K' } } })
    expect(mocks.fetch.mock.calls.find(([url]) => url.startsWith('https://fixture.invalid/'))![1].headers).toBeUndefined()
    await expect(queryCreativeOperation('skywork', { ...args, projectId: 'other' })).rejects.toThrow('当前项目')
    mocks.scope = 'scope-b'; await expect(queryCreativeOperation('skywork', args)).rejects.toThrow('connection changed')
    mocks.scope = 'scope-a'; expect((await queryCreativeOperation('skywork', args)).response.gen_status).toBe('succeeded')
  })
  it('persists an interrupted Skywork request without starting another request', async () => {
    mocks.fetch.mockRejectedValue(new Error('connection closed'))
    const args = input('skywork'), start = await startCreativeOperation('skywork', args), id = start.response.submit_id
    await waitJob('skywork', id, j => j.status === 'uncertain'); args.context.providerMeta = { task_id: id }
    await queryCreativeOperation('skywork', args); await creativeJobViews('skywork', 'project-a')
    expect(mocks.fetch).toHaveBeenCalledTimes(1)
  })
  it('keeps the Flova model key and separate conversation and recovers without resending content', async () => {
    const args = input('flova'), start = await startCreativeOperation('flova', args), id = start.response.submit_id
    await waitJob('flova', id, j => j.status === 'ready')
    const call = mocks.run.mock.calls.find(([a]) => a[0] === 'run' && a.includes('--content'))!
    expect(call[0]).toContain('conversation-1'); expect(call[0][call[0].indexOf('--content') + 1]).toContain('"real-key"')
    args.context.providerMeta = { task_id: id }; await queryCreativeOperation('flova', args)
    expect(args.writeAsset).toHaveBeenCalledTimes(1)
    expect(mocks.run.mock.calls.filter(([a]) => a.includes('--content'))).toHaveLength(1)
  })
  it('stops Flova at a user approval instead of inventing or submitting an approval response', async () => {
    const original = mocks.run.getMockImplementation()!
    mocks.run.mockImplementation(args => args[0] === 'run' && args.includes('--content') ? Promise.resolve({ project_id: 'remote-a', terminal: true, stream_chat_id: 'stream-1', pending_actions: [{ interaction_id: 'approval-1', payload: { credits: 42 } }] }) : original(args))
    const start = await startCreativeOperation('flova', input('flova'))
    const job = await waitJob('flova', start.response.submit_id, j => j.status === 'waiting')
    expect(job.pending).toEqual([{ interaction_id: 'approval-1', payload: { credits: 42 } }]); expect(job.stage).toBe('flova-review')
    expect(mocks.run.mock.calls.some(([a]) => a.includes('approval') || a.includes('resume'))).toBe(false)
    expect(mocks.fetch).not.toHaveBeenCalled()
  })
  it('recovers the exact Flova stream after interruption without another creative message', async () => {
    const original = mocks.run.getMockImplementation()!
    mocks.run.mockImplementation((args, options) => {
      if (args[0] === 'run' && args.includes('--content')) {
        options.onStderr('stream_chat_id=stream-1\n')
        return Promise.reject(new FlovaError('interrupted', { stream_chat_id: 'stream-1' }))
      }
      return original(args)
    })
    const args = input('flova'), start = await startCreativeOperation('flova', args), id = start.response.submit_id
    await waitJob('flova', id, j => j.status === 'uncertain')
    args.context.providerMeta = { task_id: id }
    expect((await queryCreativeOperation('flova', args)).response.gen_status).toBe('succeeded')
    expect(mocks.run.mock.calls.filter(([a]) => a.includes('--content'))).toHaveLength(1)
    const recoveries = mocks.run.mock.calls.filter(([a]) => a[0] === 'run' && ['status', 'result'].includes(a[1]))
    expect(recoveries).toHaveLength(2)
    for (const [args] of recoveries) { expect(args).toContain('stream-1'); expect(args).toContain('conversation-1'); expect(args).toContain('remote-a') }
  })
  it('parses SSE terminal events and builds exact edit payloads', () => {
    expect(parseSkyworkSse('event: success\r\ndata: {"file_url":\r\ndata: "https://example.com/result.png"}\r\n\r\n')).toBe('https://example.com/result.png')
    expect(() => parseSkyworkSse('event: error\ndata: {"message":"no credits"}\n\n')).toThrow('no credits')
    expect(() => parseSkyworkSse('event: progress\ndata: {"percentage":99}\n\n')).toThrow('未返回图片')
    const file = path.join(mocks.root, 'edit.png'); fs.writeFileSync(file, 'image')
    expect(skyworkBody('edit', { resolution: '4K', aspect_ratio: '16:9' }, [file])).toMatchObject({ endpoint: 'update', body: { file_id: 'from-local', operations: [{ action: 'edit', source_images: [{ mime_type: 'image/png', base64: Buffer.from('image').toString('base64') }], resolution: '4K' }] } })
  })
})
