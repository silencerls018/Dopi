import { expect, it, vi } from 'vitest'
import { dramaCardImage, galleryImageOrder, namedDramaImages } from '../../../electron/shared/drama/imageVersions'
import { appendCandidates, importPictures, sortedPictures } from './candidateUploads'
import { bindDramaImage, dramaFileError, importDramaImage } from './persistence'
import type { DramaGenerationRecord } from './generation'

vi.mock('./persistence', async importOriginal => ({
  ...await importOriginal<typeof import('./persistence')>(),
  bindDramaImage: vi.fn(),
  importDramaImage: vi.fn(),
}))

const image = (name: string) => ({ projectId: 'film', mediaKey: 'key/' + name, url: 'local/' + name, name })
const file = (name: string) => new File(['bytes'], name + '.png', { type: 'image/png' })

it('sorts each file selection naturally and validates individual files', () => {
  const input = [file('角色10'), file('角色2'), file('角色1')]
  expect(sortedPictures(input)).toEqual([input[2], input[1], input[0]])
  expect(dramaFileError(input[0])).toBe('')
  expect(dramaFileError(new File([], '空.png'))).toBeTruthy()
  expect(dramaFileError(new File(['text'], '台词.txt', { type: 'text/plain' }))).toBeTruthy()
  expect(dramaFileError({ size: 64 * 1024 * 1024 + 1 } as File)).toContain('64 MB')
})

it('reads in preview order, reports bad files and rejects cross-project results', async () => {
  const progress = vi.fn()
  vi.mocked(importDramaImage).mockResolvedValueOnce(image('10')).mockRejectedValueOnce(new Error('无法读取'))
    .mockResolvedValueOnce({ ...image('1'), projectId: 'another' })
  vi.mocked(bindDramaImage).mockResolvedValueOnce(image('2'))
  const { images, error } = await importPictures('film', [file('10'), file('坏图'), file('1'), image('2')], progress)
  expect(images).toEqual([image('10'), image('2')])
  expect(error).toContain('2 张导入失败')
  expect(error).toContain('坏图.png')
  expect(progress).toHaveBeenLastCalledWith('正在导入 4 / 4')
})

it('keeps the first copy, never promotes a batch and does not rewrite identical uploads', () => {
  const first = image('1')
  const result = appendCandidates({ status: 'idle', history: [] }, [first, { ...first, name: '副本' }])
  expect(result).toEqual({ status: 'review', history: [first] })
  expect(appendCandidates(result, [first])).toBe(result)
  const demoted = { ...result, finalDemoted: true as const }
  expect(appendCandidates(demoted, [image('2')]).finalDemoted).toBe(true)
})

it('keeps existing choices, associated prompts and duplicate names intact', () => {
  const selected = image('定稿')
  const provisional = image('暂用')
  const old: DramaGenerationRecord = { status: 'ready', selected, provisional, history: [image('旧图')],
    externalReferences: { A: image('参照') }, editedPrompts: {} }
  const next = appendCandidates(old, [selected, { ...provisional, name: '暂用副本' }, image('新图')])
  expect(next).toEqual({ ...old, history: [image('新图'), image('旧图')] })
  expect(dramaCardImage(next).image).toBe(provisional)
  expect(old.history).toEqual([image('旧图')])
})

it('keeps stable numbering across batches, while showing the newest group first in preview order', () => {
  const first = appendCandidates({ status: 'review', history: [image('老2'), image('老1')] }, [image('2'), image('10')])
  const second = appendCandidates(first, [image('B'), image('A'), image('2')])
  const reload: DramaGenerationRecord = JSON.parse(JSON.stringify(second))
  const versions = namedDramaImages('钥匙', reload)
  expect(versions.map(v => v.image.name)).toEqual(['老1', '老2', '2', '10', 'B', 'A'])
  expect(dramaCardImage(reload).image?.name).toBe('B')
  expect(galleryImageOrder(versions).map(v => v.name)).toEqual(['钥匙-5', '钥匙-6', '钥匙-3', '钥匙-4', '钥匙-2', '钥匙-1'])
  const chosen = { ...reload, selected: reload.history[2] }
  expect(galleryImageOrder(namedDramaImages('钥匙', chosen)).map(v => v.image.name)).toEqual(['10', 'B', 'A', '2', '老2', '老1'])
})
