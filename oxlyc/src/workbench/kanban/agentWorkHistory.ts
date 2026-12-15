import type { AgentBotWork, AgentTaskDetail, AgentWorkEvent, AgentWorkStatus } from '../../../electron/shared/agentWork'

export const historyKey = (projectId: string, role: string) => JSON.stringify([projectId, role])

export function timestampMs(value?: number | null): number {
  if (!value || !Number.isFinite(value)) return 0
  return value < 10_000_000_000 ? value * 1_000 : value
}

export function formatTimestamp(value?: number | null, locale = 'zh-CN'): string {
  const at = timestampMs(value)
  if (!at) return ''
  return new Intl.DateTimeFormat(locale, {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date(at))
}

const taskTime = (task: AgentTaskDetail) => timestampMs(task.updatedAt ?? task.completedAt ?? task.startedAt ?? task.createdAt)
const isFinished = (task: AgentTaskDetail) => ['done', 'archived', 'cancelled', 'canceled'].includes(task.status)
const isLive = (work: AgentBotWork) => work.busy || work.phase === 'blocked'

/** This only affects the view. Neither an active task nor a blocked one can be dismissed as history. */
export function visibleRole(role: AgentWorkStatus, cutoff: number): AgentWorkStatus {
  if (!cutoff) return role
  const tasks = role.tasks.filter(task => !isFinished(task) || taskTime(task) > cutoff)
  const botWork = role.botWork?.filter(work => isLive(work) || work.updatedAt > cutoff)
  const diag = role.diagnostic
  const live = role.status === 'working' || role.activity === 'a2a' || tasks.some(task => task.status === 'blocked')
    || (role.status === 'blocked' && diag?.phase === 'blocked')
  const latest = live || (diag?.latestActivityAt ?? 0) > cutoff
  const error = (diag?.lastErrorAt ?? 0) > cutoff || (live && role.status === 'blocked')
  const status = latest || error ? role.status : tasks.some(task => task.status === 'done') ? 'done' : 'idle'
  return {
    ...role, tasks, botWork, status,
    outcome: latest || error ? role.outcome : 'none',
    botLabel: latest ? role.botLabel : undefined,
    workSource: latest ? role.workSource : undefined,
    diagnostic: diag && {
      phase: latest || error ? diag.phase : status === 'done' ? 'done' : 'idle',
      latestActivity: latest ? diag.latestActivity : undefined,
      latestActivityAt: latest ? diag.latestActivityAt : undefined,
      lastError: error ? diag.lastError : undefined,
      lastErrorAt: error ? diag.lastErrorAt : undefined,
      events: diag.events?.filter(event => event.at > cutoff),
    },
  }
}

type HistoryRow = { key: string; at: number; priority: number } & (
  { task: AgentTaskDetail } | { work: AgentBotWork }
)

export function roleHistory(role: AgentWorkStatus) {
  const rows: HistoryRow[] = []
  const seen = new Set<string>()
  let canHide = false
  for (const task of role.tasks) {
    const finished = isFinished(task)
    rows.push({ key: JSON.stringify([task.boardId, task.id]), task, at: taskTime(task),
      priority: task.status === 'running' ? 0 : task.status === 'blocked' ? 1 : finished ? 3 : 2 })
    if (finished) canHide = true
    if (task.deliveryDiagnostic?.summary) seen.add(task.deliveryDiagnostic.summary.trim())
    if (task.waitingReason) seen.add(task.waitingReason.trim())
    seen.add(task.title.trim())
  }
  for (const work of role.botWork ?? []) {
    rows.push({ key: work.id, work, at: work.updatedAt, priority: work.busy ? 0 : work.phase === 'blocked' ? 1 : 3 })
    if (!isLive(work)) canHide = true
    if (work.error) seen.add(work.error.trim())
    if (work.reply) seen.add(work.reply.trim())
  }
  rows.sort((a, b) => a.priority - b.priority || b.at - a.at)

  // The latest activity is often also the last event. Prefer one dated copy.
  const diag = role.diagnostic
  const events: AgentWorkEvent[] = []
  const add = (event: AgentWorkEvent) => {
    const text = event.summary.trim()
    if (!text || seen.has(text)) return
    seen.add(text)
    events.push(event)
  }
  if (diag?.lastError) add({ id: 'error', at: diag.lastErrorAt ?? 0, kind: 'error', summary: diag.lastError })
  for (const event of [...(diag?.events ?? [])].reverse()) {
    if (!event.id.startsWith('bot:')) add(event)
  }
  if (diag?.latestActivity && (role.workSource !== 'bot' || diag.phase === 'tool'
    || (!role.botWork?.length && !['done', 'idle'].includes(diag.phase)))) {
    add({ id: 'activity', at: diag.latestActivityAt ?? 0, kind: diag.phase === 'error' ? 'error' : 'activity', summary: diag.latestActivity })
  }
  if (events.length && role.status !== 'working' && role.status !== 'blocked' && role.activity !== 'a2a') canHide = true
  return { rows, events: events.sort((a, b) => b.at - a.at), canHide }
}
