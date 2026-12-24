import { describe, expect, it } from 'vitest'
import { revisionDifference } from './promptRevisionDifference'

describe('inline image prompt revision summary', () => {
  it('reports just the chosen phrase even when a word segment crosses the selection', () => {
    expect(revisionDifference('框\r\n烫金字', '框\r\n烫银字', { start: 2, end: 4 })).toEqual({ removed: '烫金', inserted: '烫银' })
  })
  it('highlights whole words and leaves the unchanged model parameters out', () => {
    expect(revisionDifference('a bright blue sky --ar 3:2', 'a brighter blue sky --ar 3:2')).toEqual({
      removed: 'bright', inserted: 'brighter',
    })
    expect(revisionDifference('身穿黑色衬衫', '身穿白色衬衫')).toEqual({ removed: '黑色', inserted: '白色' })
  })
  it('covers multiple edits together and keeps emoji intact', () => {
    expect(revisionDifference('a black hat, white shoes.', 'a red hat, brown shoes.')).toEqual({
      removed: 'black hat, white', inserted: 'red hat, brown',
    })
    expect(revisionDifference('left 👩‍🎨 right', 'left 👩‍💻 right')).toEqual({ removed: '👩‍🎨', inserted: '👩‍💻' })
  })
  it('shows insertions, removals and otherwise invisible layout changes', () => {
    expect(revisionDifference('one', 'one!')).toEqual({ removed: '', inserted: '!' })
    expect(revisionDifference('one!', 'one')).toEqual({ removed: '!', inserted: '' })
    expect(revisionDifference('a b', 'a\r\nb')).toEqual({ removed: '空格', inserted: '↵' })
  })
})
