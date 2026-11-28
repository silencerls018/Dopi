import { describe, expect, it } from 'vitest'
import { normalizeToV3 } from './conversationsStore'

describe('conversationsStore v3 role buckets', () => {
  it('preserves valid roles and rejects unsafe role identifiers', () => {
    const empty = { activeId: null, threads: [] }
    const camera = {
      activeId: 't1',
      threads: [{ id: 't1', title: 'Lens', createdAt: 1, updatedAt: 2, messages: [] }],
    }
    const out = normalizeToV3({
      v: 3,
      roles: {
        director: { creation: empty, generation: empty },
        cinematographer: { creation: camera, generation: empty },
        '../invalid': { creation: camera, generation: camera },
      },
    }, 1_000)

    expect(Object.keys(out.roles)).toEqual(['director', 'cinematographer'])
    expect(out.roles.cinematographer.creation.activeId).toBe('t1')
  })

  it('migrates v2 conversations into the director bucket only', () => {
    const out = normalizeToV3({
      v: 2,
      creation: { activeId: null, threads: [] },
      generation: { activeId: null, threads: [] },
    }, 1_000)

    expect(Object.keys(out.roles)).toEqual(['director'])
  })
})
