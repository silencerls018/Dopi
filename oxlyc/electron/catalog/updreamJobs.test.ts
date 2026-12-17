import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProcessOperationInput } from './processOperation'
import { parseUpdreamModels, updreamModelKey, type UpdreamKind } from './updreamSchema'

const test = vi.hoisted(() => ({
  root: '', scope: '', project: '', cli: vi.fn(), fetch: vi.fn(), write: vi.fn(),
}))
vi.mock('./updreamProcess', () => ({
  updreamRoot: () => test.root, initializeUpdreamIdentity: async () => {},
  assertUpdreamIdentity: (scope: string) => {
    if (scope !== test.scope) throw new Error('账号已切换')
    return { scope }
  },
  safeUpdreamError: (value: unknown) => value instanceof Error ? value.message : String(value),
  runUpdreamCli: test.cli, UpdreamCommandError: class extends Error { data = {} },
}))
vi.mock('./updreamService', () => ({ updreamBoundCanvas: () => ({ id: test.project }) }))
vi.mock('../hardenedFetch', () => ({ hardenedFetch: test.fetch }))
vi.mock('../assets/localAssetFile', () => ({ absolutePathFromLocalAssetUrlAnyProject: () => null }))
import { queryUpdreamOperation, startUpdreamOperation } from './updreamJobs'

const project = '1900000000000000001'
const task = '9f1c2d3e-0000-4000-8000-00000000abcd'
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1cAAAAASUVORK5CYII=', 'base64')
const config = { value: 'sample', label: 'Sample', max_reference_images: 2 }
function input(type: UpdreamKind = 'image', params = {}): ProcessOperationInput {
  const model = parseUpdreamModels(type, [config])[0]
  return {
    process: { parser: 'updream-cli', bin: 'updream', args: ['create'] }, projectId: 'local', writeAsset: test.write,
    context: {
      model: { vendorKey: 'updream', modelKey: updreamModelKey(model), kind: model.kind,
        meta: { updreamModel: model, updreamScope: 'a', updreamAvailable: true } },
      request: { kind: type === 'text' ? 'chat' : 'text_to_image', prompt: '画布测试', params: { ...params, idempotencyKey: 'same' } },
    },
  }
}
const poll = (original: ProcessOperationInput, id: string) => ({
  ...original, context: { ...original.context, providerMeta: { task_id: id } },
})
const calls = (action: string) => test.cli.mock.calls.filter(([args]) => args.includes(action))
beforeEach(() => {
  test.root = fs.mkdtempSync(path.join(os.tmpdir(), 'updream-jobs-'))
  test.scope = 'a'
  test.project = project
  test.cli.mockReset().mockImplementation(async (args: string[]) => {
    if (args[0] === 'model') return { models: [config] }
    if (args[0] === 'project') return { project_id: project }
    if (args.includes('asset')) return { asset: { url: 'https://example.invalid/asset.png' } }
    if (args.includes('generate')) return { task_id: task, project_id: project, status: 'pending', node_id: 92 }
    if (args.includes('task')) return { task_id: task, status: 'completed', result_urls: ['https://example.invalid/result.png'] }
    throw new Error('Unexpected command')
  })
  test.fetch.mockReset().mockResolvedValue({ bytes: png })
  test.write.mockReset().mockImplementation((_project, _bytes, name) => ({ data: { url: 'oxlyc-local://asset/local/' + name } }))
})
afterEach(() => fs.rmSync(test.root, { recursive: true, force: true }))

describe('Updream task submission and resumption', () => {
  it('submits once, pins the original project through rebinding, coalesces polling and reuses imported results', async () => {
    const request = input()
    const [a, b] = await Promise.all([startUpdreamOperation(request), startUpdreamOperation(request)])
    expect(a.response).toEqual(b.response)
    expect(a.response.gen_status).toBe('queued')
    const query = poll(request, a.response.submit_id)
    test.project = '1900000000000000002'
    const [first, second] = await Promise.all([queryUpdreamOperation(query), queryUpdreamOperation(query)])
    expect(first.response).toEqual(second.response)
    expect(first.response.urls[0]).toMatch(/^oxlyc-local:\/\/asset\/local\//)
    expect(calls('task')[0][0]).toEqual(['--project', project, 'task', 'get', task])
    expect((await queryUpdreamOperation(query)).response).toEqual(first.response)
    expect((await startUpdreamOperation(request)).response).toEqual(first.response)
    expect(calls('generate')).toHaveLength(1)
    expect(calls('task')).toHaveLength(1)
    expect(test.write).toHaveBeenCalledTimes(1)
    expect(test.write.mock.calls[0][4]).toMatchObject({ updreamProjectId: project, updreamTaskId: task })
  })

  it('checks account, project, model, and the returned task ID before accepting any output', async () => {
    const { response } = await startUpdreamOperation(input())
    const query = poll(input(), response.submit_id)
    await expect(queryUpdreamOperation({ ...query, projectId: 'another' })).rejects.toThrow('不匹配')
    await expect(queryUpdreamOperation(poll(input('audio'), response.submit_id))).rejects.toThrow('不匹配')
    test.scope = 'b'
    await expect(queryUpdreamOperation(query)).rejects.toThrow('账号')
    test.scope = 'a'
    test.cli.mockResolvedValueOnce({ task_id: 'another', status: 'completed', result_urls: ['https://example.invalid/wrong.png'] })
    await expect(queryUpdreamOperation(query)).rejects.toThrow('不一致')
    expect(test.fetch).not.toHaveBeenCalled()
    expect(test.write).not.toHaveBeenCalled()
  })

  it('rejects colliding submission keys when a caller changes the request', async () => {
    const original = startUpdreamOperation(input())
    const different = input()
    different.context.request = { prompt: '另一个任务', params: { idempotencyKey: 'same' } }
    await expect(startUpdreamOperation(different)).rejects.toThrow('不一致')
    await original
    await expect(startUpdreamOperation(different)).rejects.toThrow('原任务')
    expect(calls('generate')).toHaveLength(1)
  })

  it('uploads references as unique project assets and sends the generated parameters using a private temporary file', async () => {
    const original = test.cli.getMockImplementation()!
    let wire
    test.cli.mockImplementation(async (...args) => {
      const argv = args[0] as string[]
      if (argv.includes('generate')) wire = JSON.parse(fs.readFileSync(argv[argv.indexOf('--params-json') + 1], 'utf8'))
      return original(...args)
    })
    const url = 'data:image/png;base64,' + png.toString('base64')
    const { response } = await startUpdreamOperation(input('image', { updream_mode: 'reference', updream_image_ref: [url], skip_billing: true }))
    const args = calls('generate')[0][0]
    expect(calls('asset')).toHaveLength(1)
    expect(wire).toEqual({ num_images: 1, reference_images: ['https://example.invalid/asset.png'] })
    expect(args[args.indexOf('--idempotency-key') + 1]).toBe(response.submit_id.slice(8))
    expect(fs.existsSync(args[args.indexOf('--params-json') + 1])).toBe(false)
    expect(JSON.stringify(args)).not.toContain('base64')
  })

  it('rejects arbitrary OS paths and unsupported reference counts before upload or payment', async () => {
    await expect(startUpdreamOperation(input('image', { updream_image_ref: ['file:///not-an-asset.png'] }))).rejects.toThrow('无法读取')
    await expect(startUpdreamOperation(input('image', { updream_image_ref: ['a', 'b', 'c'] }))).rejects.toThrow('数量')
    expect(calls('asset')).toHaveLength(0)
    expect(calls('generate')).toHaveLength(0)
  })

  it('retains a partial multi-output download after connection failure and resumes without uploading or regenerating', async () => {
    const { response } = await startUpdreamOperation(input())
    const query = poll(input(), response.submit_id)
    test.cli.mockResolvedValue({ task_id: task, status: 'completed', result_urls: ['https://example.invalid/1', 'https://example.invalid/2'] })
    test.fetch.mockResolvedValueOnce({ bytes: png }).mockRejectedValueOnce(new Error('Network error'))
    await expect(queryUpdreamOperation(query)).rejects.toThrow('下载失败')
    expect(test.write).toHaveBeenCalledTimes(1)
    const done = await queryUpdreamOperation(query)
    expect(done.response.urls).toHaveLength(2)
    expect(test.write).toHaveBeenCalledTimes(2)
    expect(calls('generate')).toHaveLength(1)
  })

  it('never retries an uncertain paid submission, even after reading the receipt again', async () => {
    const original = test.cli.getMockImplementation()!
    test.cli.mockImplementation(async (...args) => {
      if (args[0].includes('generate')) throw new Error('Timeout')
      return original(...args)
    })
    const request = input()
    const first = await startUpdreamOperation(request)
    expect(first.response).toMatchObject({ gen_status: 'failed', fail_reason: expect.stringContaining('不会自动重发') })
    expect((await startUpdreamOperation(request)).response).toEqual(first.response)
    expect(calls('generate')).toHaveLength(1)
  })

  it('keeps completed text separate from media URLs', async () => {
    const request = input('text')
    const { response } = await startUpdreamOperation(request)
    const text = '测试文字和 https://example.invalid/example.mp4'
    test.cli.mockResolvedValueOnce({ task_id: task, status: 'completed', result_text: text })
    const done = await queryUpdreamOperation(poll(request, response.submit_id))
    expect(done.response).toMatchObject({ gen_status: 'succeeded', text, urls: [] })
    expect(test.fetch).not.toHaveBeenCalled()
    expect(test.write).not.toHaveBeenCalled()
  })
})
