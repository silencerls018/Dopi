import type { AssistantArea, AssistantRoleId } from './assistantRoles'

export type CrewActivityTask = {
  id: string
  title: string
  assignee?: string
  body?: string | null
  status: string
  result?: string | null
  sessionId?: string | null
  projectId?: string | null
  createdBy?: string | null
  createdAt?: number | null
  completedAt?: number | null
}

export type CrewActivityEvent = {
  id: string
  /** Preserved origin for side-effect consumers; older display-only events may omit it. */
  projectId?: string
  kind: 'assignment' | 'reply' | 'a2a-request' | 'a2a-reply'
  fromRoleId: string
  toRoleId: string
  title: string
  content: string
  status: string
  at: number
  /** Original durable task body; consumers use its structured scene marker without displaying it twice. */
  taskBody?: string
  /** 导演 brief 中与摄影 CUT 对应的情绪依据；只用于本地人话投影，不新增模型调用。 */
  directorShots?: CrewDirectorShotContext[]
}

export type CrewDirectorShotContext = {
  shotId: string
  emotionalPressure: string
  audienceEffect: string
  visibleBeatChange: string
}

export type A2aCrewActivity = {
  id: string
  taskId: string
  kind: 'a2a-request' | 'a2a-reply'
  peer: string
  sourceSessionId: string
  content: string
  at: number
}

type TimelineMessage = { id: string; role: string; createdAt?: number }

export type AnchoredCrewActivity = {
  beforeMessage: Map<string, CrewActivityEvent[]>
  tail: CrewActivityEvent[]
}

function timelineMs(value: number | null | undefined): number | null {
  if (!Number.isFinite(value) || !value || value < 0) return null
  return value < 1_000_000_000_000 ? value * 1000 : value
}

/**
 * 保持聊天气泡原有顺序，只把活动卡插入第一条“发生时间晚于活动”的气泡之前。
 * 旧会话没有消息时间戳时，A2A/Kanban 均发生在角色生成回复期间，因此放在末条
 * assistant 回复之前；这让旧记录也从“永远在底部”恢复为本轮过程顺序。
 */
export function anchorCrewActivity(
  messages: readonly TimelineMessage[],
  events: readonly CrewActivityEvent[],
): AnchoredCrewActivity {
  const beforeMessage = new Map<string, CrewActivityEvent[]>()
  const tail: CrewActivityEvent[] = []
  const sortedEvents = [...events].sort((a, b) => (timelineMs(a.at) ?? 0) - (timelineMs(b.at) ?? 0))
  const knownMessageTimes = messages.map((message) => timelineMs(message.createdAt))
  const hasKnownMessageTime = knownMessageTimes.some((at) => at !== null)
  const legacyTrailingAssistant = !hasKnownMessageTime
    ? [...messages].reverse().find((message) => message.role === 'assistant')
    : undefined

  for (const event of sortedEvents) {
    const eventAt = timelineMs(event.at)
    let target: TimelineMessage | undefined
    if (eventAt !== null) {
      target = messages.find((_, index) => {
        const messageAt = knownMessageTimes[index]
        return messageAt !== null && messageAt > eventAt
      })
      if (!target) {
        const last = messages[messages.length - 1]
        const lastAt = knownMessageTimes[messages.length - 1]
        if (last?.role === 'assistant' && lastAt === null) target = last
      }
    }
    target ??= legacyTrailingAssistant
    if (!target) {
      tail.push(event)
      continue
    }
    const group = beforeMessage.get(target.id) ?? []
    group.push(event)
    beforeMessage.set(target.id, group)
  }
  return { beforeMessage, tail }
}

const ROLE_ALIAS: Record<string, string> = {
  'director': 'film-director',
  'art-director': 'production-designer',
}

function canonicalRole(value: string): string {
  return ROLE_ALIAS[value] ?? value
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function parseRecord(source?: string | null): Record<string, unknown> | null {
  if (!source?.trim()) return null
  try {
    return record(JSON.parse(source))
  } catch {
    return null
  }
}

function findCrewBrief(value: unknown): Record<string, unknown> | null {
  const source = record(value)
  if (!source) return null
  if (source.schema === 'crew-brief/v3') return source
  for (const nested of Object.values(source)) {
    if (Array.isArray(nested)) continue
    const found = findCrewBrief(nested)
    if (found) return found
  }
  return null
}

function directorShotsFromBrief(brief: Record<string, unknown>): CrewDirectorShotContext[] {
  if (!Array.isArray(brief.director_shot_plan)) return []
  return brief.director_shot_plan.flatMap((value) => {
    const shot = record(value)
    if (!shot) return []
    return [{
      shotId: String(shot.shot_id || '').trim(),
      emotionalPressure: String(shot.emotional_pressure || '').trim(),
      audienceEffect: String(shot.audience_effect || '').trim(),
      visibleBeatChange: String(shot.visible_beat_change || '').trim(),
    }]
  })
}

function directorShotsByTaskKey(tasks: readonly CrewActivityTask[]): Map<string, CrewDirectorShotContext[]> {
  const result = new Map<string, CrewDirectorShotContext[]>()
  for (const task of tasks) {
    const brief = findCrewBrief(parseRecord(task.result)) ?? findCrewBrief(parseRecord(task.body))
    if (!brief) continue
    const shots = directorShotsFromBrief(brief)
    const briefId = String(brief.brief_id || '').trim()
    result.set(task.id, shots)
    if (briefId) result.set(briefId, shots)
  }
  return result
}

function parseOrigin(sessionId?: string | null): { projectId: string; roleId: string; area: AssistantArea } | null {
  const match = sessionId?.match(/^oxlyc:role:(.+?):([^:]+):(creation|generation):/)
  if (!match) return null
  return { projectId: match[1], roleId: canonicalRole(match[2]), area: match[3] as AssistantArea }
}

export function crewEventsFromTasks(
  tasks: readonly CrewActivityTask[],
  input: { projectId: string; area: AssistantArea; roleId?: AssistantRoleId },
): CrewActivityEvent[] {
  const events: CrewActivityEvent[] = []
  const directorShotsByKey = directorShotsByTaskKey(tasks)
  const viewerRole = input.roleId ? canonicalRole(input.roleId) : null
  for (const task of tasks) {
    const sessionOrigin = parseOrigin(task.sessionId)
    // Durable worker tasks may use a run/session id that does not encode the
    // Oxlyc project. agent-status has already resolved their explicit
    // project_id; keep those tasks visible to the creation workflow so reply
    // payloads (notably production-design-canvas/v1) can reach auto-delivery.
    const explicitProjectId = task.projectId?.trim()
    const origin = sessionOrigin ?? (explicitProjectId === input.projectId
      ? {
          projectId: explicitProjectId,
          roleId: canonicalRole(task.createdBy || 'film-director'),
          area: input.area,
        }
      : null)
    if (!origin || origin.projectId !== input.projectId || origin.area !== input.area) continue
    const assignee = canonicalRole(task.assignee ?? '')
    if (!assignee || (viewerRole && viewerRole !== origin.roleId && viewerRole !== assignee)) continue
    if (task.body?.trim() && origin.roleId !== assignee) {
      events.push({
        id: `${task.id}:assignment`, kind: 'assignment', fromRoleId: origin.roleId, toRoleId: assignee,
        projectId: origin.projectId,
        title: task.title, content: task.body.trim(), status: task.status, at: Number(task.createdAt || 0),
      })
    }
    if (task.result?.trim()) {
      const handoff = parseRecord(task.result)
      const contextKey = String(handoff?.root_task_id || handoff?.brief_id || '').trim()
      const directorShots = contextKey ? directorShotsByKey.get(contextKey) : undefined
      events.push({
        id: `${task.id}:reply`, kind: 'reply', fromRoleId: assignee, toRoleId: origin.roleId,
        projectId: origin.projectId,
        title: task.title, content: task.result.trim(), status: task.status,
        at: Number(task.completedAt || task.createdAt || 0),
        ...(task.body?.trim() ? { taskBody: task.body.trim() } : {}),
        ...(directorShots ? { directorShots } : {}),
      })
    }
  }
  return events.sort((a, b) => a.at - b.at)
}

export function crewEventsFromA2a(
  activity: readonly A2aCrewActivity[],
  input: { projectId: string; area: AssistantArea; roleId?: AssistantRoleId },
): CrewActivityEvent[] {
  const events: CrewActivityEvent[] = []
  const viewerRole = input.roleId ? canonicalRole(input.roleId) : null
  for (const item of activity) {
    const origin = parseOrigin(item.sourceSessionId)
    const peer = canonicalRole(item.peer)
    if (!origin || origin.projectId !== input.projectId || origin.area !== input.area) continue
    if (viewerRole && viewerRole !== origin.roleId && viewerRole !== peer) continue
    const request = item.kind === 'a2a-request'
    events.push({
      id: item.id,
      projectId: origin.projectId,
      kind: item.kind,
      fromRoleId: request ? origin.roleId : peer,
      toRoleId: request ? peer : origin.roleId,
      title: `A2A · ${item.taskId}`,
      content: item.content,
      // A2A records a clarification message, not a unit of formal work. The
      // durable Kanban task remains the only source of running/done state.
      status: 'done',
      at: Number(item.at || 0),
    })
  }
  return events.sort((a, b) => a.at - b.at)
}
