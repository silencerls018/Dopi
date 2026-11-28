import { describe, expect, it } from 'vitest'
import type { GenerationNodeResult } from '../model/generationCanvasTypes'
import { findCollapsedImageBatchUrl } from './imageBatchIdentityRecovery'

const urls = [0, 1, 2, 3].map((index) => `https://cdn/image-${index}.png`)
function collapsed(index: number): GenerationNodeResult {
  return { id: `node-task-batch-${index}`, taskId: 'task-batch', type: 'image', createdAt: 1,
    url: 'oxlyc-local://asset/p/image-0.bin', providerUrl: urls[0], thumbnailUrl: urls[index],
    raw: { data: { id: 'task-batch', status: 'completed', result: { images: [{ url: urls }] } } },
  }
}

describe('findCollapsedImageBatchUrl', () => {
  it('recovers each affected result by its own task index while preserving the primary', () => {
    expect(findCollapsedImageBatchUrl(collapsed(0))).toBeNull()
    for (const index of [1, 2, 3]) expect(findCollapsedImageBatchUrl(collapsed(index))).toBe(urls[index])
  })

  it('also recovers when the thumbnail was independently localized', () => {
    expect(findCollapsedImageBatchUrl({ ...collapsed(3), thumbnailUrl: 'oxlyc-local://asset/p/image-3.bin' })).toBe(urls[3])
  })

  it('leaves healthy .bin batch results and locally edited results alone', () => {
    for (const index of [1, 2, 3]) {
      expect(findCollapsedImageBatchUrl({ ...collapsed(index), url: `oxlyc-local://asset/p/image-${index}.bin`, providerUrl: urls[index] })).toBeNull()
    }
    expect(findCollapsedImageBatchUrl({ ...collapsed(2), id: 'image-crop-node-123' })).toBeNull()
    expect(findCollapsedImageBatchUrl({ ...collapsed(2), url: 'oxlyc-local://asset/p/edited.png' })).toBeNull()
  })

  it('requires a matching task, canonical in-range index and corroborating remote thumbnail', () => {
    for (const patch of [
      { taskId: 'other-task' }, { id: 'node-task-batch-4' }, { id: 'node-task-batch-01' },
      { id: 'node-task-batch-1-extra' }, { thumbnailUrl: urls[3] },
      { raw: { images: urls } },
      { raw: { data: { id: 'task-batch', status: 'completed', result: { images: [{ url: [urls[0], urls[0]] }] } } } },
    ]) expect(findCollapsedImageBatchUrl({ ...collapsed(1), ...patch })).toBeNull()
  })
})
