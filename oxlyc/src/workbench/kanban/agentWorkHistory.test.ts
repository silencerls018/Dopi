import { describe, expect, it } from 'vitest'
import type { AgentWorkStatus } from '../../../electron/shared/agentWork'
import { historyKey, roleHistory, visibleRole } from './agentWorkHistory'
import { visualState } from './agentBannerPresentation'

const base: AgentWorkStatus = {
  assignee: 'director', displayName: 'Director', workSource: 'bot', status: 'idle', outcome: 'responded',
  botLabel: '已回复', counts: { running: 0, pending: 0, blocked: 0, done: 0 }, tasks: [],
  botWork: [{ id: 'reply', profile: 'director', source: 'chat', request: 'A', reply: 'B',
    busy: false, phase: 'done', outcome: 'responded', startedAt: 100, updatedAt: 300 }],
  diagnostic: { phase: 'done', latestActivity: 'B', latestActivityAt: 300, events: [
    { id: 'bot:1', at: 300, kind: 'reply', summary: 'B' },
  ] },
}

describe('role details', () => {
  it('hides past records only in their own project and restores new replies', () => {
    const hidden = { [historyKey('a', 'director')]: 301 }
    const cleared = visibleRole(base, hidden[historyKey('a', 'director')])
    expect(visualState(cleared)).toBe('idle')
    expect(cleared.botLabel).toBeUndefined()
    expect(roleHistory(cleared)).toEqual({ rows: [], events: [], canHide: false })
    const other = visibleRole(base, hidden[historyKey('b', 'director')])
    expect(visualState(other)).toBe('responded')
    expect(roleHistory(other).rows).toHaveLength(1)
    expect(roleHistory(visibleRole(base, 200)).rows).toHaveLength(1)
  })

  it('keeps running, blocked and queued tasks and orders them before recent history', () => {
    const role = { ...base, tasks: ['done', 'pending', 'blocked', 'running'].map((status, i) =>
      ({ id: status, title: status, status, createdAt: 1700000000 - i })) }
    const { rows, canHide } = roleHistory(visibleRole(role, 1700000000001))
    expect(rows.map(row => 'task' in row && row.task.id)).toEqual(['running', 'blocked', 'pending'])
    expect(canHide).toBe(false)
  })

  it('keeps useful diagnostics once and omits a repeat of the same reply', () => {
    expect(roleHistory(base).events).toEqual([])
    const events = roleHistory({ ...base, workSource: undefined, diagnostic: {
      phase: 'error', latestActivity: 'Timeout', lastError: 'Timeout', lastErrorAt: 300, events: [
        { id: '1', at: 100, kind: 'tool', summary: 'Write output' },
        { id: '2', at: 300, kind: 'error', summary: 'Timeout' },
      ],
    } }).events
    expect(events.map(e => e.summary)).toEqual(['Timeout', 'Write output'])
  })
})
