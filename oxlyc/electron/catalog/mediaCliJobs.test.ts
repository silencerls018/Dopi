import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProcessOperationInput } from './processOperation'
const mocks = vi.hoisted(() => ({ root: '', scope: 'scope-a', run: vi.fn(), bound: vi.fn(), fetch: vi.fn() }))
vi.mock('./mediaCliProcess', async original => ({ ...await original<typeof import('./mediaCliProcess')>(), mediaCliRoot: (p: string) => path.join(mocks.root, p), runMediaCli: mocks.run }))
vi.mock('./mediaCliService', () => ({ boundMediaCliCanvas: mocks.bound, requireMediaCliIdentity: async (_p: string, scope?: string) => { if (scope && scope !== mocks.scope) throw new Error('account changed'); return mocks.scope } }))
vi.mock('../hardenedFetch', () => ({ hardenedFetch: mocks.fetch }))
import { startMediaCliOperation, queryMediaCliOperation } from './mediaCliJobs'
import { mediaCliModelKey, type MediaCliProvider } from './mediaCliContract'
import { nadouModel, xiaoyunqueModel } from './mediaCliSchema'
import { readMediaCliJob } from './mediaCliJobStore'

const image = { name: 'Exact official name', ratio: { options: [3] } }, nd = { name: 'exact-server-id', defaults: { count: 1 } }
function input(p: MediaCliProvider): ProcessOperationInput {
  const model = p === 'xiaoyunque' ? xiaoyunqueModel(image, 'image')! : nadouModel(nd, 'text2img', 'Official')!
  return { process: { bin: p, parser: 'media-cli', args: ['create', p] }, projectId: 'project-a',
    context: { model: { modelKey: mediaCliModelKey(model), meta: { mediaCliModel: model, mediaCliScope: 'scope-a' } }, request: { prompt: 'Original prompt', params: { media_cli_mode: model.modes[0].id } } },
    writeAsset: vi.fn(() => ({ data: { url: 'oxlyc-local://asset/project-a/result.png' } })) }
}
beforeEach(() => {
  vi.clearAllMocks(); mocks.root = fs.mkdtempSync(path.join(os.tmpdir(), 'media-cli-jobs-')); mocks.scope = 'scope-a'
  mocks.bound.mockResolvedValue({ id: 'canvas-a', name: 'Original', spaceId: '42' })
  mocks.fetch.mockResolvedValue({ bytes: Buffer.from('image'), contentType: 'image/png' })
  mocks.run.mockImplementation(async (p, args: string[], options) => {
    const at = (flag: string) => args[args.indexOf(flag) + 1]
    if (p === 'xiaoyunque') {
      if (args[0] === 'model') return { model: image }
      if (args[0] === 'generate-image') return { thread_id: 'thread-original', run_id: 'run-original' }
      if (args[0] === 'query-result') { const out = path.join(at('--download-dir'), '0.png'); fs.writeFileSync(out, 'image'); return { completed: true, images: [{ download_url: 'https://example.com/0.png?signature=rotating', output_path: out }] } }
      if (args[0] === 'upload-file') return { asset_id: 'asset-original' }
      if (args.includes('create_biz_node')) return { ok: true }
    } else {
      if (args[0] === 'model') return { schema: nd }
      if (args.includes('create')) return { created_node_ids: ['node-original'] }
      if (args[1] === 'get') return { nodes: [], edges: [] }
      if (args[1] === 'node' && args[2] === 'list') return { nodes: [{ id: 'node-original', data: { modelName: nd.name, prompt: 'Original prompt', aiTaskId: 'task-original', url: 'https://example.com/result.png', taskStatus: 'SUCCESS' } }] }
      if (args[0] === 'points') return { points: 100 }
      if (args[0] === 'space') return { current: { id: '42' } }
      if (args.includes('estimate')) return { estimate_sha256: 'a'.repeat(64) }
      if (args.includes('run')) { fs.writeFileSync(at('--receipt-file'), JSON.stringify({ task_id: options.stdin.operations[0].function_id.endsWith('SUBMIT') ? 'task-original' : undefined })); return {} }
      if (args.includes('wait')) return {}
    }
    throw new Error(`Unexpected ${p} ${args.join(' ')}`)
  })
})
afterEach(() => { vi.unstubAllEnvs(); fs.rmSync(mocks.root, { recursive: true, force: true }) })
describe('media task ownership and recovery', () => {
  it.each(['xiaoyunque', 'nadou'] as const)('%s prevents any remote work in a no-generation environment', async p => {
    vi.stubEnv('OXLYC_MEDIA_CLI_NO_GENERATION', '1')
    await expect(startMediaCliOperation(p, input(p))).rejects.toThrow('禁止')
    expect(mocks.run).not.toHaveBeenCalled()
  })
  it.each(['xiaoyunque', 'nadou'] as const)('%s imports into the original project and queries the original canvas without resubmitting', async p => {
    const args = input(p), started = await startMediaCliOperation(p, args)
    expect(started.response.gen_status).toBe('queued')
    mocks.bound.mockResolvedValue({ id: 'canvas-b', spaceId: '99' })
    args.context.providerMeta = { task_id: started.response.submit_id }
    const before = mocks.run.mock.calls.length
    const done = await queryMediaCliOperation(p, args)
    expect(done.response.gen_status).toBe('succeeded')
    expect(args.writeAsset).toHaveBeenCalledWith('project-a', expect.any(Buffer), expect.any(String), 'image/png', expect.objectContaining({ remoteCanvasId: 'canvas-a', remoteSpaceId: '42' }))
    const queries = mocks.run.mock.calls.slice(before)
    expect(queries.some(([, a]) => a[0].startsWith('generate') || a.includes('--confirm-estimate-sha256'))).toBe(false)
    expect(queries.filter(([, a]) => a.includes('--canvas-id')).every(([, a]) => a[a.indexOf('--canvas-id') + 1] === 'canvas-a')).toBe(true)
    await queryMediaCliOperation(p, args)
    expect(args.writeAsset).toHaveBeenCalledTimes(1)
    await expect(queryMediaCliOperation(p, { ...args, projectId: 'other-project' })).rejects.toThrow('不属于')
    mocks.scope = 'another-account'
    await expect(queryMediaCliOperation(p, args)).rejects.toThrow('account changed')
  })
  it('does not repeat an uncertain remote canvas write on result recovery', async () => {
    const args = input('xiaoyunque'), started = await startMediaCliOperation('xiaoyunque', args), original = mocks.run.getMockImplementation()!
    mocks.run.mockImplementation(async (p, a, o) => { if (a.includes('create_biz_node')) throw new Error('connection lost after write'); return original(p, a, o) })
    args.context.providerMeta = { task_id: started.response.submit_id }
    await expect(queryMediaCliOperation('xiaoyunque', args)).rejects.toThrow('connection lost')
    await expect(queryMediaCliOperation('xiaoyunque', args)).rejects.toThrow('不会重复')
    expect(mocks.run.mock.calls.filter(([, a]) => a.includes('create_biz_node'))).toHaveLength(1)
    expect(mocks.run.mock.calls.filter(([, a]) => a[0] === 'generate-image')).toHaveLength(1)
    expect(args.writeAsset).toHaveBeenCalledTimes(1)
  })
  it('recovers Nadou from the original accepted receipt after a submit timeout', async () => {
    const args = input('nadou'), original = mocks.run.getMockImplementation()!
    mocks.run.mockImplementation(async (p, a, o) => { const result = await original(p, a, o); if (a.includes('--confirm-estimate-sha256')) throw new Error('timeout after submit'); return result })
    const start = await startMediaCliOperation('nadou', args)
    expect(start.response.gen_status).toBe('queued')
    args.context.providerMeta = { task_id: start.response.submit_id }
    expect((await queryMediaCliOperation('nadou', args)).response.gen_status).toBe('succeeded')
    expect(mocks.run.mock.calls.filter(([, a]) => a.includes('--confirm-estimate-sha256'))).toHaveLength(1)
    expect(readMediaCliJob('nadou', start.response.submit_id).taskId).toBe('task-original')
    const estimate = mocks.run.mock.calls.find(([, a]) => a.includes('estimate'))!
    const submit = mocks.run.mock.calls.find(([, a]) => a.includes('--confirm-estimate-sha256'))!
    expect(estimate[2].stdin).toEqual(submit[2].stdin)
  })
  it('rejects a callback overwritten by another task', async () => {
    const args = input('nadou'), start = await startMediaCliOperation('nadou', args), original = mocks.run.getMockImplementation()!
    mocks.run.mockImplementation(async (p, a, o) => { const result = await original(p, a, o); if (a[1] === 'node' && a[2] === 'list') result.nodes[0].data.aiTaskId = 'foreign-task'; return result })
    args.context.providerMeta = { task_id: start.response.submit_id }
    await expect(queryMediaCliOperation('nadou', args)).rejects.toThrow('其他任务')
    expect(args.writeAsset).not.toHaveBeenCalled()
  })
})
