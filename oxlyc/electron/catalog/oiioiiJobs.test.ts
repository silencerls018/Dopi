import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { OiioiiModel } from './oiioiiContract'
import type { ProcessOperationInput } from './processOperation'
const mocks = vi.hoisted(() => ({ root: '', scope: 'account-a', canvas: 'canvas-a', cli: vi.fn(), write: vi.fn() }))
vi.mock('./oiioiiProcess', () => ({ oiioiiRoot: () => mocks.root,
  oiioiiIdentity: () => ({ scope: mocks.scope }), assertOiioiiIdentity: (scope: string) => { if (scope !== mocks.scope) throw new Error('账号已变更'); return { scope } },
  runOiioiiCli: mocks.cli, OiioiiCommandError: class extends Error { details = {}; code = 'TEST' },
}))
vi.mock('./oiioiiService', () => ({ oiioiiCanvases: async () => ({ scope: mocks.scope, current: { id: mocks.canvas }, missing: false }) }))
import { oiioiiGenerationArgs, queryOiioiiOperation, startOiioiiOperation } from './oiioiiJobs'
const model: OiioiiModel = { id: 10, key: 'image', name: 'Image', domain: 'image', generation_input_contract: { media: { image: true }, prompt_only_supported: true } }
const input = (): ProcessOperationInput => ({ process: { parser: 'oiioii-cli', bin: 'oiioii', args: ['create'] }, projectId: 'project-a', writeAsset: mocks.write,
  context: { model: { modelKey: 'oiioii-10', meta: { oiioiiModel: model, oiioiiScope: mocks.scope } }, request: { prompt: 'test', params: {} } } })
beforeEach(() => {
  vi.clearAllMocks(); mocks.scope = 'account-a'; mocks.canvas = 'canvas-a'; mocks.root = fs.mkdtempSync(path.join(os.tmpdir(), 'oiioii-job-test-'))
  mocks.write.mockReturnValue({ data: { url: 'oxlyc-local://asset/project-a/result.png' } })
  mocks.cli.mockImplementation(async (args: string[]) => {
    if (args[0] === 'inspect') return { models: [model] }
    if (args[0] === 'points') return { tier: 'member' }
    if (args.includes('--dry-run')) return { valid: true }
    if (args.includes('task')) return { task: { workspaceId: 'canvas-a', mediaType: 'image', status: 'succeeded', resourceUris: ['hogi://image/result'] } }
    if (args[0] === 'record') { const file = args[args.indexOf('--output') + 1]; fs.writeFileSync(file, 'fixture'); return { path: file, mime_type: 'image/png' } }
    if (args.includes('image')) return { local_task_id: 'task-official', task_id: 'backend-task', status: 'queued' }
    throw new Error('Unexpected command')
  })
})
afterEach(() => fs.rmSync(mocks.root, { recursive: true, force: true }))
describe('OiiOii submission and recovery', () => {
  it('pins submitted workspace after selection changes and imports into the original project exactly once', async () => {
    const started = await startOiioiiOperation(input())
    mocks.canvas = 'canvas-b'
    const query = { ...input(), context: { providerMeta: { task_id: started.response.submit_id } } }
    const done = await queryOiioiiOperation(query)
    expect(done.response).toMatchObject({ gen_status: 'succeeded', video_url: ['oxlyc-local://asset/project-a/result.png'] })
    expect(mocks.cli).toHaveBeenCalledWith(['--workspace', 'canvas-a', 'task', 'status', 'task-official'], expect.anything(), 90000)
    expect(mocks.write.mock.calls[0][0]).toBe('project-a')
    await queryOiioiiOperation(query); expect(mocks.write).toHaveBeenCalledTimes(1)
    expect(mocks.cli.mock.calls.filter(([args]) => args.includes('--model-id') && !args.includes('--dry-run'))).toHaveLength(1)
  })
  it('rejects cross-project and cross-account task reads', async () => {
    const started = await startOiioiiOperation(input()), id = started.response.submit_id
    expect(() => queryOiioiiOperation({ ...input(), projectId: 'project-b', context: { providerMeta: { task_id: id } } })).toThrow('不属于')
    mocks.scope = 'account-b'
    expect(() => queryOiioiiOperation({ ...input(), context: { providerMeta: { task_id: id } } })).toThrow('账号已变更')
  })
  it('blocks a paid submission when official dry-run validation rejects a parameter', async () => {
    const original = mocks.cli.getMockImplementation()!
    mocks.cli.mockImplementation(async (...args: unknown[]) => { if ((args[0] as string[]).includes('--dry-run')) throw new Error('duration not supported'); return original(...args) })
    await expect(startOiioiiOperation(input())).rejects.toThrow('duration not supported')
    expect(mocks.cli.mock.calls.filter(([args]) => args.includes('--model-id') && !args.includes('--dry-run'))).toHaveLength(0)
  })
  it('does not resubmit when a submission outcome is unknown', async () => {
    const original = mocks.cli.getMockImplementation()!
    mocks.cli.mockImplementation(async (...args: unknown[]) => { const argv = args[0] as string[]; if (argv.includes('--model-id') && !argv.includes('--dry-run')) throw new Error('timeout'); return original(...args) })
    const started = await startOiioiiOperation(input())
    expect(started.response).toMatchObject({ gen_status: 'failed', fail_reason: expect.stringContaining('不会自动再次提交') })
    await queryOiioiiOperation({ ...input(), context: { providerMeta: { task_id: started.response.submit_id } } })
    expect(mocks.cli.mock.calls.filter(([args]) => args.includes('--model-id') && !args.includes('--dry-run'))).toHaveLength(1)
  })
  it('uses exact model IDs and validates references instead of falling back to text-only', () => {
    expect(oiioiiGenerationArgs(model, 'test', {}, { image: ['hogi://image/a'], video: [], audio: [] })).toEqual(['image', 'edit', '--prompt', 'test', '--model-id', '10', '--image', 'hogi://image/a'])
    expect(() => oiioiiGenerationArgs(model, 'test', { oiioii_reference_mode: 'true' }, { image: [], video: [], audio: [] })).toThrow('参考素材')
    expect(() => oiioiiGenerationArgs(model, 'test', {}, { image: ['a', 'b'], video: [], audio: [] })).toThrow('一张')
  })
})
