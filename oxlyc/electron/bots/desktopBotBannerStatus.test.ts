import { describe, expect, it } from 'vitest'
import type { AgentWorkStatus } from '../shared/agentWork'
import { mergeDesktopBotBannerStatus } from './desktopBotBannerStatus'
import type { DesktopBotSessionWork } from './desktopBotWorkState'

function dispatch(i: number, patch: Partial<DesktopBotSessionWork> = {}): DesktopBotSessionWork {
  return {
    projectId: 'project', profile: 'film-director', sessionId: `delivery:${i}`, busy: false,
    background: true, updatedAt: i, phase: 'done', outcome: 'responded', summary: '',
    work: { source: 'dispatch', sender: 'gaffer', senderSessionId: 'real-id', startedAt: i,
      request: `task ${i}`, reply: `answer ${i}` },
    ...patch,
  }
}

describe('BOT work in the role banner', () => {
  it('preserves the board stop target and pairs each verified assignment with its own reply for both roles', () => {
    const board: AgentWorkStatus = { assignee: 'film-director', displayName: '导演', status: 'working',
      tasks: [{ id: 'board', title: 'Live', status: 'running' }], counts: { running: 1, pending: 0, blocked: 0, done: 0 } }
    const entries = mergeDesktopBotBannerStatus([board], 'project', [dispatch(1), dispatch(2), dispatch(1)])
    expect(entries.map(entry => entry.assignee)).toEqual(['film-director', 'gaffer'])
    expect(entries[0].workSource).toBeUndefined()
    expect(entries[0].tasks).toEqual(board.tasks)
    expect(entries[1].tasks).toEqual([])
    expect(board.botWork).toBeUndefined()
    for (const entry of entries) {
      expect(entry.botWork?.map(({ request, reply, senderSessionId }) => [request, reply, senderSessionId]))
        .toEqual([['task 2', 'answer 2', 'real-id'], ['task 1', 'answer 1', 'real-id']])
      expect(entry.botWork?.[0].sessionId).toBeUndefined()
    }
  })

  it('never exposes the messages, tool summaries or links of another project, even during live work', () => {
    const result = mergeDesktopBotBannerStatus([], 'project', [dispatch(1, {
      busy: true, phase: 'tool', projectId: 'elsewhere', summary: 'other tool', label: 'other label',
    })])
    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({ projectScope: 'other', botCanStop: false })
    expect(JSON.stringify(result)).not.toMatch(/other tool|real-id|task 1|answer 1|other label/)
  })

  it('bounds history without displacing open work or overriding blocked board tasks', () => {
    const sessions = Array.from({ length: 10 }, (_, i) => dispatch(i + 1))
    sessions.push(dispatch(0, { busy: true, phase: 'running', outcome: 'none' }))
    const entries = mergeDesktopBotBannerStatus([], 'project', sessions)
    expect(entries[0].botWork?.map(item => item.startedAt)).toEqual([10, 9, 8, 7, 6, 0])
    const [blocked] = mergeDesktopBotBannerStatus([{ assignee: 'film-director', displayName: '导演', status: 'blocked',
      tasks: [{ id: 'problem', title: 'Blocked', status: 'blocked' }], counts: { running: 0, pending: 0, blocked: 1, done: 0 } }],
      'project', [dispatch(3)])
    expect(blocked.status).toBe('blocked')
    expect(blocked.botWork?.[0].reply).toBe('answer 3')
  })
})
