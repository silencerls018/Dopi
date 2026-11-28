import { describe, expect, it } from 'vitest'
import type { GenerationNodeResult } from './generationCanvasTypes'
import { mergeGenerationResultHistory } from './generationResultHistory'

function result(id: string, url?: string): GenerationNodeResult {
  return { id, type: 'image', url, createdAt: 1 }
}

describe('mergeGenerationResultHistory', () => {
  it('keeps newest results first and removes duplicate identities', () => {
    const current = result('current')
    const previous = result('previous')
    expect(mergeGenerationResultHistory(current, previous, [previous, result('older')]))
      .toEqual([current, previous, result('older')])
  })

  it('falls back to media identity and ignores results without one', () => {
    const current = result('', 'asset://same')
    expect(mergeGenerationResultHistory(current, undefined, [result('', 'asset://same'), result('')]))
      .toEqual([current])
  })
})
