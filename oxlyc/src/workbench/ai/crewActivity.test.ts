import { describe, expect, it } from 'vitest'

import { anchorCrewActivity, crewEventsFromA2a, crewEventsFromTasks } from './crewActivityModel'

describe('crew activity projection', () => {
  const task = {
    id: 't1',
    title: '美术方案',
    assignee: 'production-designer',
    body: '请完成场景与道具方案',
    status: 'done',
    result: 'production-design-handoff/v1',
    createdAt: 100,
    completedAt: 200,
    sessionId: 'oxlyc:role:project-1:director:creation:active',
  }

  it('shows the real assignment and handoff to both director and assignee', () => {
    const art = crewEventsFromTasks([task], { projectId: 'project-1', area: 'creation', roleId: 'art-director' })
    const director = crewEventsFromTasks([task], { projectId: 'project-1', area: 'creation', roleId: 'director' })
    expect(art.map((event) => [event.kind, event.fromRoleId, event.toRoleId, event.content])).toEqual([
      ['assignment', 'film-director', 'production-designer', '请完成场景与道具方案'],
      ['reply', 'production-designer', 'film-director', 'production-design-handoff/v1'],
    ])
    expect(art.map((event) => event.status)).toEqual(['done', 'done'])
    expect(art.find((event) => event.kind === 'reply')?.taskBody).toBe('请完成场景与道具方案')
    expect(director).toEqual(art)
  })

  it('keeps an unanswered A2A request as communication rather than Kanban work', () => {
    const events = crewEventsFromA2a([{
      id: 'pending', taskId: 'task-pending', kind: 'a2a-request', peer: 'gaffer',
      sourceSessionId: 'oxlyc:role:project-1:director:creation:active', content: 'ping', at: 100,
    }], { projectId: 'project-1', area: 'creation', roleId: 'gaffer' })
    expect(events[0].status).toBe('done')
  })

  it('does not leak another project or department into the current role chat', () => {
    expect(crewEventsFromTasks([task], { projectId: 'project-2', area: 'creation', roleId: 'art-director' })).toEqual([])
    expect(crewEventsFromTasks([task], { projectId: 'project-1', area: 'creation', roleId: 'gaffer' })).toEqual([])
  })

  it('uses the resolved task project when a durable worker session id has no Oxlyc origin', () => {
    const durableTask = {
      ...task,
      id: 't-durable',
      sessionId: '20260826_014253_4ada38',
      projectId: 'project-1',
      createdBy: 'director',
      result: 'production-design-canvas/v1',
    }
    const events = crewEventsFromTasks([durableTask], {
      projectId: 'project-1', area: 'creation', roleId: 'director',
    })
    expect(events.map((event) => [event.kind, event.fromRoleId, event.toRoleId])).toEqual([
      ['assignment', 'film-director', 'production-designer'],
      ['reply', 'production-designer', 'film-director'],
    ])
    expect(crewEventsFromTasks([durableTask], {
      projectId: 'project-2', area: 'creation', roleId: 'director',
    })).toEqual([])
  })

  it('lets project-wide canvas delivery see replies from art and program-owned sessions', () => {
    const art = { ...task, id: 'art-owned', projectId: 'project-1',
      sessionId: 'oxlyc:role:project-1:production-designer:creation:active',
      result: '{"schema":"production-design-canvas/v1"}' }
    const program = { ...task, id: 'program-owned', assignee: 'oxlyc-program-assembly',
      projectId: 'project-1', sessionId: 'oxlyc:role:project-1:oxlyc-program-assembly:creation:active',
      result: '{"schema":"final-video-prompts/v3"}' }
    const visible = crewEventsFromTasks([art, program], { projectId: 'project-1', area: 'creation' })
    expect(visible.filter(event => event.kind === 'reply').map(event => event.fromRoleId))
      .toEqual(['production-designer', 'oxlyc-program-assembly'])
    expect(crewEventsFromTasks([art, program], { projectId: 'project-2', area: 'creation' })).toEqual([])
    expect(crewEventsFromTasks([art, program], { projectId: 'project-1', area: 'creation', roleId: 'film-director' }))
      .toEqual([])
  })

  it('exposes a completed program final to the director canvas delivery bridge', () => {
    const program = {
      ...task,
      id: 't-program', assignee: 'oxlyc-program-assembly',
      body: 'stage: final_synthesis\nexecution_mode: program_assembly/v1',
      result: '{"schema":"final-video-prompts/v3"}',
    }
    const events = crewEventsFromTasks([program], {
      projectId: 'project-1', area: 'creation', roleId: 'film-director',
    })
    expect(events.find((event) => event.kind === 'reply')).toMatchObject({
      fromRoleId: 'oxlyc-program-assembly', taskBody: program.body,
      content: program.result,
    })
  })

  it('joins director emotion context onto a cinematographer reply without another model call', () => {
    const root = {
      id: 'brief-1', title: '导演根任务', assignee: 'film-director', status: 'done',
      projectId: 'project-1', createdBy: 'film-director',
      sessionId: 'oxlyc:role:project-1:film-director:creation:active',
      result: JSON.stringify({
        schema: 'director-plan/v1',
        brief: {
          schema: 'crew-brief/v3', brief_id: 'brief-1',
          director_shot_plan: [{
            shot_id: 'SHOT-01', emotional_pressure: '人物压住悲伤',
            audience_effect: '观众感到克制', visible_beat_change: '目光移向窗外',
          }],
        },
      }),
    }
    const camera = {
      id: 'camera-1', title: '摄影方案', assignee: 'cinematographer', status: 'done',
      projectId: 'project-1', createdBy: 'film-director',
      sessionId: '20260826_worker', createdAt: 110, completedAt: 120,
      result: JSON.stringify({
        schema: 'cinematography-handoff/v2', root_task_id: 'brief-1', brief_id: 'brief-1',
        cuts: [{ cut_id: 'CUT-01', emotion_source_shot_id: 'SHOT-01' }],
      }),
    }

    const reply = crewEventsFromTasks([root, camera], {
      projectId: 'project-1', area: 'creation', roleId: 'director',
    }).find((event) => event.id === 'camera-1:reply')

    expect(reply?.directorShots).toEqual([{
      shotId: 'SHOT-01', emotionalPressure: '人物压住悲伤',
      audienceEffect: '观众感到克制', visibleBeatChange: '目光移向窗外',
    }])
  })

  it('projects A2A requests and replies into both participants chats', () => {
    const activity = [
      {
        id: 'a1', taskId: 'task-a', kind: 'a2a-request' as const, peer: 'art-director',
        sourceSessionId: 'oxlyc:role:project-1:director:creation:active', content: '请确认在线', at: 100,
      },
      {
        id: 'a2', taskId: 'task-a', kind: 'a2a-reply' as const, peer: 'art-director',
        sourceSessionId: 'oxlyc:role:project-1:director:creation:active', content: '确认在线', at: 101,
      },
    ]
    const art = crewEventsFromA2a(activity, { projectId: 'project-1', area: 'creation', roleId: 'art-director' })
    const director = crewEventsFromA2a(activity, { projectId: 'project-1', area: 'creation', roleId: 'director' })
    expect(art.map((event) => [event.kind, event.fromRoleId, event.toRoleId, event.content])).toEqual([
      ['a2a-request', 'film-director', 'production-designer', '请确认在线'],
      ['a2a-reply', 'production-designer', 'film-director', '确认在线'],
    ])
    expect(director).toEqual(art)
    expect(crewEventsFromA2a(activity, { projectId: 'project-2', area: 'creation', roleId: 'art-director' })).toEqual([])
    expect(crewEventsFromA2a(activity, { projectId: 'project-1', area: 'creation', roleId: 'gaffer' })).toEqual([])
  })

  it('anchors activity between the user request and the later assistant reply', () => {
    const events = crewEventsFromA2a([
      { id: 'a1', taskId: 'task-a', kind: 'a2a-request', peer: 'art-director', sourceSessionId: 'oxlyc:role:project-1:director:creation:active', content: 'request', at: 1_700_000_002 },
      { id: 'a2', taskId: 'task-a', kind: 'a2a-reply', peer: 'art-director', sourceSessionId: 'oxlyc:role:project-1:director:creation:active', content: 'reply', at: 1_700_000_003 },
    ], { projectId: 'project-1', area: 'creation', roleId: 'director' })
    const anchored = anchorCrewActivity([
      { id: 'user', role: 'user', createdAt: 1_700_000_001_000 },
      { id: 'assistant', role: 'assistant', createdAt: 1_700_000_004_000 },
    ], events)
    expect(anchored.beforeMessage.get('assistant')?.map((event) => event.id)).toEqual(['a1', 'a2'])
    expect(anchored.tail).toEqual([])
  })

  it('places legacy activity before the trailing assistant instead of at the bottom', () => {
    const event = { id: 'legacy', kind: 'a2a-reply' as const, fromRoleId: 'art-director', toRoleId: 'director', title: 'A2A', content: 'ok', status: 'done', at: 2 }
    const anchored = anchorCrewActivity([
      { id: 'user', role: 'user' },
      { id: 'assistant', role: 'assistant' },
    ], [event])
    expect(anchored.beforeMessage.get('assistant')).toEqual([event])
    expect(anchored.tail).toEqual([])
  })
})
