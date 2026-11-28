import { describe, expect, it } from 'vitest'
import { dramaCardImage, dramaTurnaroundBase, effectiveDramaImage, isFinalDramaTurnaround, namedDramaImages } from './imageVersions'

const image = (mediaKey: string, projectId = 'p') => ({ projectId, mediaKey, url: 'oxlyc-local://asset/' + projectId + '/' + mediaKey })
const base = image('base.png'), sheet = image('sheet.png'), other = image('other.png')

describe('approved portrait and turnaround versions', () => {
  it('keeps ordinary selections and provisional previews independent from the approved source', () => {
    const record = { selected: base, provisional: other, history: [sheet, other, base], turnaroundSources: { [sheet.mediaKey]: base.mediaKey } }
    expect(isFinalDramaTurnaround(record)).toBe(false)
    expect(dramaTurnaroundBase(record)).toBe(base)
    expect(effectiveDramaImage(record)).toBe(other)
    expect(dramaCardImage(record)).toMatchObject({ role: 'provisional', image: other })
    expect(dramaTurnaroundBase({ provisional: other, history: [sheet] })).toBeUndefined()
  })

  it('publishes the approved sheet under the original name and preserves access to its portrait and all alternatives', () => {
    const record = { selected: sheet, provisional: other, history: [sheet, other, base], turnaroundSources: { [sheet.mediaKey]: base.mediaKey } }
    expect(isFinalDramaTurnaround(record)).toBe(true)
    expect(dramaTurnaroundBase(record)).toBe(base)
    expect(effectiveDramaImage(record)).toBe(sheet)
    expect(dramaCardImage(record)).toEqual({ image: sheet, role: 'turnaround', label: '正式三视图' })
    expect(namedDramaImages('林岚', record).map(row => [row.name, row.image, row.role])).toEqual([
      ['林岚', sheet, 'selected'], ['林岚-1', base, 'candidate'], ['林岚-2', other, 'candidate'],
    ])
    expect(dramaTurnaroundBase({ ...record, history: [sheet, image('base.png', 'foreign')] })).toBeUndefined()
  })
})
