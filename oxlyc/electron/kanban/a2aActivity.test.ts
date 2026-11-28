import { describe, expect, it } from 'vitest'

import { readA2aActivity } from './a2aActivity'

describe('readA2aActivity', () => {
  it('accepts valid A2A events from Hermes', async () => {
    const event = {
      id: 'task-1:a2a-reply', taskId: 'task-1', kind: 'a2a-reply', peer: 'art-director',
      sourceSessionId: 'oxlyc:role:project-1:director:creation:active', content: 'done', at: 2,
    }
    const result = await readA2aActivity({ run: async () => ({ code: 0, stdout: JSON.stringify([event]), stderr: '' }) })
    expect(result).toEqual([event])
  })

  it('returns an empty list for invalid output', async () => {
    const result = await readA2aActivity({ run: async () => ({ code: 0, stdout: 'not-json', stderr: '' }) })
    expect(result).toEqual([])
  })
})
