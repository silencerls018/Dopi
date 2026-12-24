import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { TaskRequest, TaskResult } from '../runtime'
import { projectDirById } from '../projects/repository'
import { queryCanvasImageSubmission, recordCanvasImageSubmission } from './canvasImageSubmissions'
import { canvasImageReceiptId } from '../shared/canvasImageReceipt'

vi.mock('../projects/repository', () => ({ projectDirById: vi.fn(), resolveProjectRelativePath: (_id: string, relative: string) => path.join(dir, relative) }))
const payload = { vendor: 'vendor-a', request: { kind: 'text_to_image', prompt: 'test', extras: {
  projectId: 'p', nodeId: 'n', nodeTitle: '远景', sceneName: '1-1', modelKey: 'model-a', idempotencyKey: 'operation-1', deferAssetLocalization: true,
} } satisfies TaskRequest }
const lookup = { projectId: 'p', nodeId: 'n', taskId: canvasImageReceiptId('operation-1') }
const done: TaskResult = { id: 'provider-id', kind: 'text_to_image', status: 'succeeded', assets: [{ type: 'image', url: 'https://example.com/image.png' }], raw: { privateDebug: 'omit-me' } }
let dir: string
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'canvas-image-receipt-'))
  vi.mocked(projectDirById).mockReturnValue(dir)
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

it('can reconnect while the first response is still pending, then replays the completed output from disk', async () => {
  let finish!: (value: TaskResult) => void
  const submit = vi.fn(() => new Promise<TaskResult>(resolve => { finish = resolve }))
  const query = vi.fn()
  const submitted = recordCanvasImageSubmission(payload, submit)
  expect((await queryCanvasImageSubmission(lookup, query)).result).toMatchObject({ status: 'running', id: lookup.taskId })
  await expect(queryCanvasImageSubmission({ ...lookup, nodeId: 'different' }, query)).rejects.toThrow()
  finish(done)
  await submitted
  expect((await queryCanvasImageSubmission(lookup, query)).result).toEqual({ ...done, raw: null })
  await recordCanvasImageSubmission(payload, submit)
  expect(submit).toHaveBeenCalledTimes(1)
  expect(query).not.toHaveBeenCalled()
  const files = fs.readdirSync(path.join(dir, '.oxlyc/image-receipts'))
  expect(fs.readFileSync(path.join(dir, '.oxlyc/image-receipts', files[0]), 'utf8')).not.toContain('omit-me')
})

it('rechecks a missing local Doubao image on the original route without a new submission', async () => {
  const vendor = 'doubao-native-image'
  const missing = { ...done, id: 'media-34c763a0-6a57-4236-a7d5-8dc47b542704', assets: [{ type: 'image' as const, url: 'oxlyc-local://asset/p/.oxlyc/media/missing.png' }] }
  const submit = vi.fn(async () => missing)
  await recordCanvasImageSubmission({ ...payload, vendor }, submit)
  const query = vi.fn(async () => ({ vendor, result: done }))
  const reply = await queryCanvasImageSubmission({ ...lookup, resumeDoubao: true }, query)
  expect(reply.result).toEqual(done)
  expect(query).toHaveBeenCalledWith(expect.objectContaining({ vendor, taskId: missing.id, projectId: 'p' }))
  expect(submit).toHaveBeenCalledTimes(1)
})

it('can recover an asynchronous provider id from the saved local receipt and original route', async () => {
  await recordCanvasImageSubmission(payload, async () => ({ ...done, status: 'queued', assets: [] }))
  const query = vi.fn(async () => ({ result: done, vendor: 'vendor-a' }))
  await queryCanvasImageSubmission({ ...lookup, sceneName: '1-2', vendor: 'changed' }, query)
  expect(query).toHaveBeenCalledWith(expect.objectContaining({ taskId: 'provider-id', vendor: 'vendor-a', modelKey: 'model-a', sceneName: '1-1', nodeTitle: '远景' }))
  expect((await queryCanvasImageSubmission(lookup, query)).result.status).toBe('succeeded')
  expect(query).toHaveBeenCalledTimes(1)
})

it.each([true,false])('freezes the selected 4K edit delivery on the original local receipt (%s)',async contracted=>{
  const request:TaskRequest={...payload.request,kind:'image_edit',extras:{...payload.request.extras,shotBlockingWhiteBase:contracted,
    resolution:'2160p',aspect_ratio:'16:9'}}
  await recordCanvasImageSubmission({vendor:'sixhome',request},async()=>({...done,kind:'image_edit',status:'queued',assets:[]}))
  const queried=vi.fn(async()=>({vendor:'sixhome',result:{...done,kind:'image_edit' as const}}))
  await queryCanvasImageSubmission({...lookup,shotBlocking4kDelivery:!contracted},queried)
  const args=queried.mock.calls as unknown as Array<[Record<string,unknown>]>
  expect(args[0][0]).toMatchObject({taskId:'provider-id',taskKind:'image_edit',vendor:'sixhome'})
  expect(args[0][0].shotBlocking4kDelivery).toBe(contracted?true:undefined)
})

it('keeps uncertain submissions queryable without placing another order', async () => {
  const submit = vi.fn(async () => { throw new Error('gateway timeout') })
  await expect(recordCanvasImageSubmission(payload, submit)).rejects.toThrow('timeout')
  await expect(queryCanvasImageSubmission(lookup, vi.fn())).rejects.toThrow('尚未返回可查询的任务号')
  await expect(recordCanvasImageSubmission(payload, submit)).rejects.toThrow('找回原任务')
  expect(submit).toHaveBeenCalledTimes(1)
})

it.each([true, false])('queries the original id after a lookup failure on initial response: %s', async initialFailure => {
  const failed: TaskResult = { ...done, status: 'failed', assets: [], raw: { code: 'task_tracking_lost' } }
  const submit = vi.fn(async () => initialFailure ? failed : { ...failed, status: 'queued' as const })
  await recordCanvasImageSubmission(payload, submit)
  const query = vi.fn().mockResolvedValueOnce({ result: failed, vendor: payload.vendor }).mockResolvedValue({ result: done, vendor: payload.vendor })
  expect((await queryCanvasImageSubmission(lookup, query)).result).toEqual(failed)
  expect((await queryCanvasImageSubmission(lookup, query)).result).toEqual(done)
  expect(query).toHaveBeenCalledTimes(2)
  expect(query).toHaveBeenLastCalledWith(expect.objectContaining({ taskId: done.id }))
  expect(submit).toHaveBeenCalledTimes(1)
})
