import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { canvasCreationName, createCanvasOnce } from './canvasCreation'
import { nadouCanvasWebUrl, xiaoyunqueCanvasWebUrl, flovaProjectWebUrl } from './mediaCanvasUrls'

let root: string
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'canvas-create-')) })
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })
const input = () => ({ projectId: 'local', scope: 'account', name: 'Canvas', requestId: randomUUID() })

it('never resends an unknown creation outcome, including after reopening its persisted journal', async () => {
  const request = input(), create = vi.fn().mockRejectedValue(new Error('connection lost'))
  await expect(createCanvasOnce(root, request, create)).rejects.toThrow('可能已受理')
  expect(fs.existsSync(path.join(root, 'canvas-creations', request.requestId + '.json'))).toBe(true)
  await expect(createCanvasOnce(root, request, create)).rejects.toThrow('不会重复创建')
  expect(create).toHaveBeenCalledTimes(1)
})
it('reuses a completed receipt but refuses a changed account, local project, name or space', async () => {
  const request = input(), create = vi.fn().mockResolvedValue({ workflow_id: 'remote' })
  await createCanvasOnce(root, request, create)
  expect(await createCanvasOnce(root, request, create)).toEqual({ workflow_id: 'remote' })
  for (const patch of [{ scope: 'other' }, { projectId: 'other' }, { name: 'other' }, { spaceId: 'other' }]) {
    await expect(createCanvasOnce(root, { ...request, ...patch }, create)).rejects.toThrow('创建目标已改变')
  }
  expect(create).toHaveBeenCalledTimes(1)
})
it('validates the name and receipt filename before remote writes', async () => {
  expect(canvasCreationName({ ...input(), name: '  新画布  ' }, 50)).toBe('新画布')
  for (const name of ['', '-flag', 'x'.repeat(51)]) expect(() => canvasCreationName({ ...input(), name }, 50)).toThrow()
  const create = vi.fn()
  await expect(createCanvasOnce(root, { ...input(), requestId: '../outside' }, create)).rejects.toThrow('标识无效')
  expect(create).not.toHaveBeenCalled()
})
it('opens old Nadou IDs through the verified website route and honors canvasEntryUrl', () => {
  expect(nadouCanvasWebUrl('old-canvas', { nadou_url: 'nadou://canvas/old-canvas' })).toBe('https://nadoupro.iqiyi.com/canvaspro/edit/old-canvas')
  expect(nadouCanvasWebUrl('new-canvas', { canvasEntryUrl: 'https://nadoupro.iqiyi.com/canvaspro/edit/new-canvas?from=official' })).toContain('?from=official')
  for (const url of ['https://evil.example/canvaspro/edit/new-canvas', 'https://nadoupro.iqiyi.com/canvaspro/edit/different', 'nadou://canvas/new-canvas']) expect(() => nadouCanvasWebUrl('new-canvas', { url })).toThrow()
})
it('preserves Xiaoyunque overview links but rejects links to another project', () => {
  const url = 'https://xyq.jianying.com/novel/detail/canvas?projectId=9007199254740993123&overviewPippitAssetId=overview'
  expect(xiaoyunqueCanvasWebUrl(url, '9007199254740993123')).toBe(url)
  expect(() => xiaoyunqueCanvasWebUrl(url, 'different')).toThrow()
})
it('fills a missing Flova project URL and rejects a foreign site or mismatched project', () => {
  expect(flovaProjectWebUrl('project-123')).toBe('https://www.flova.ai/project/?id=project-123')
  expect(() => flovaProjectWebUrl('project-123', 'https://evil.example')).toThrow()
  expect(() => flovaProjectWebUrl('project-123', 'https://www.flova.ai/project/?id=other')).toThrow()
})
