import { uiText } from '../../../electron/i18n/uiText'
import { ProjectBoardButton } from './ProjectBoardButton'
// 看板 Agent 工作状态横幅（Issue #73：宇辰想知道"我给看板安排的 Agent 到底在不在干活"）。
//
// 位置：工作台 app-bar 下方，全局可见。轮询主进程读看板（kanban.db），按 Agent 显示：
//   - 正在工作（只有 running 任务）→ 高亮 + 呼吸点
//   - 异常（blocked）→ 红色提示；点击可看任务与脱敏错误
//   - 工作完成（有 done 任务、无进行中）→ 绿色对勾
//   - 空闲（无任务）→ 弱化
//
// 省算力策略：先调轻量 mtime 探针，只有看板数据库变了才真正触发 CLI 读取（避免每几秒 spawn
// 一次 Hermes Python）。即便完全拿不到数据（Hermes 未装 / 无 kanban.db），横幅也不崩，回退为空态。
import React from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import {
  IconAlertCircle,
  IconCheck,
  IconChevronDown,
  IconClock,
  IconPlayerPlay,
  IconPlayerStop,
  IconPlugConnectedX,
  IconTrash,
} from '@tabler/icons-react'
import { cn } from '../../utils/cn'
import { SemanticDotIcon } from '../../ui/animation/SemanticDotIcon'
import { WorkDotMatrix } from '../../ui/animation/WorkDotMatrix'
import { formatTokens, isAnimatedWork, visualState } from './agentBannerPresentation'
import { AgentErrorText } from './AgentErrorText'
import './agentWorkBanner.css'
import type { DesktopBotUsage } from '../../../electron/shared/desktopBotUsage'
import { useProjectTaskHistoryState } from '../project/projectTaskHistoryState'
import { useChatAutoScroll } from '../ai/useChatAutoScroll'
import { getDesktopActiveProjectId, subscribeDesktopActiveProjectIdChange } from '../../desktop/activeProject'
import {
  parsePromptExportContractError,
  summarizePromptExports,
  type PromptExportStatusItem,
} from './promptExportStatusView'

type AgentWorkStatusItem = {
  assignee: string
  displayName: string
  status: 'working' | 'blocked' | 'done' | 'idle'
  workSource?: 'bot'
  botLabel?: string
  botCanStop?: boolean
  connectivity?: 'online' | 'offline'
  activity?: 'idle' | 'a2a' | 'kanban'
  outcome?: 'none' | 'responded' | 'done' | 'error' | 'stopped'
  projectScope?: 'current' | 'other'
  activeProjectId?: string
  activeProjectName?: string
  boardId?: string
  usage?: { available?: boolean; inputTokens: number; outputTokens: number; totalTokens: number; deltaTokens?: number }
  runningTask?: string
  lastDoneTask?: string
  counts: { running: number; blocked: number; pending: number; done: number }
  tasks: Array<{
    deliveryDiagnostic?: { stage: string; summary: string; stopped: boolean; draftSaved: boolean; updatedAt: number }
    waitingReason?: string
    id: string
    title: string
    status: string
    startedAt?: number | null
    completedAt?: number | null
    createdAt?: number | null
    updatedAt?: number | null
    currentRunId?: number | null
    projectId?: string
    projectName?: string
    boardId?: string
    usage?: { available?: boolean; inputTokens: number; outputTokens: number; totalTokens: number; deltaTokens?: number }
  }>
  diagnostic?: {
    phase: 'running' | 'thinking' | 'tool' | 'waiting' | 'blocked' | 'error' | 'done' | 'idle'
    latestActivity?: string
    latestActivityAt?: number
    lastError?: string
    lastErrorAt?: number
    events?: Array<{
      id: string
      at: number
      kind: 'activity' | 'thinking' | 'tool' | 'error' | 'reply'
      summary: string
    }>
  }
}

type AgentWorkStatusPayload = {
  ok: boolean
  agents: AgentWorkStatusItem[]
  promptExports?: PromptExportStatusItem[]
  runUsage?: CrewRunUsageHistory
  botUsage?: DesktopBotUsage
  dbMtimeMs: number
  fetchedAt: number
  warning?: string
}

type CrewRunUsageSnapshot = {
  available?: boolean
  runId: string
  startedAt: number
  finished: boolean
  inputTokens: number
  outputTokens: number
  totalTokens: number
  deltaTokens?: number
  roles: Array<{
    assignee: string
    displayName: string
    inputTokens: number
    outputTokens: number
    totalTokens: number
    deltaTokens?: number
  }>
}

type CrewRunUsageHistory = {
  current?: CrewRunUsageSnapshot
  previous?: CrewRunUsageSnapshot
}

const CREW_ROSTER: Array<{ assignee: string; nameKey: string }> = [
  { assignee: 'film-director', nameKey: 'agentBanner.crew.director' },
  { assignee: 'screenwriter', nameKey: 'agentBanner.crew.screenwriter' },
  { assignee: 'cinematographer', nameKey: 'agentBanner.crew.cinematographer' },
  { assignee: 'gaffer', nameKey: 'agentBanner.crew.gaffer' },
  { assignee: 'production-designer', nameKey: 'agentBanner.crew.productionDesigner' },
  { assignee: 'storyboard-artist', nameKey: 'assistantRoles.storyboardArtist.name' },
]

function withIdleCrewRoster(agents: AgentWorkStatusItem[], translate: (key: string) => string): AgentWorkStatusItem[] {
  const byAssignee = new Map(agents.map((agent) => [agent.assignee, agent]))
  const roster = CREW_ROSTER.map(
    ({ assignee, nameKey }) => {
      const displayName = translate(nameKey)
      const existing = byAssignee.get(assignee)
      return existing ? { ...existing, displayName } : {
        assignee,
        displayName,
        status: 'idle' as const,
        counts: { running: 0, blocked: 0, pending: 0, done: 0 },
        tasks: [],
        diagnostic: { phase: 'idle' as const, events: [] },
      }
    },
  )
  const builtIns = new Set(CREW_ROSTER.map((item) => item.assignee))
  return [...roster, ...agents.filter((agent) => !builtIns.has(agent.assignee))]
}

/** 轮询间隔：跟看板 dispatcher 节奏匹配即可，别太频繁烧算力。 */
const POLL_MS = 8_000
const CLEARED_AT_KEY = 'oxlyc.agent-work-banner.cleared-at.v1'
const PROMPT_EXPORT_PANEL_ID = '__prompt-export__'

function BannerDetails({ host, children, onClose }: { host: HTMLDivElement | null; children: React.ReactNode; onClose: () => void }): React.ReactPortal | null {
  const panelRef = React.useRef<HTMLDivElement>(null)
  const [style, setStyle] = React.useState<React.CSSProperties>({ visibility: 'hidden' })
  React.useLayoutEffect(() => {
    if (!host) return
    const place = () => {
      const rect = host.getBoundingClientRect()
      const margin = 12
      const width = Math.min(720, window.innerWidth - margin * 2)
      const top = Math.min(rect.bottom + 6, window.innerHeight - margin)
      setStyle({ left: Math.max(margin, Math.min(rect.left + 16, window.innerWidth - width - margin)), top, width, maxHeight: Math.max(0, window.innerHeight - top - margin) })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [host])
  React.useEffect(() => {
    const dismiss = (event: PointerEvent) => {
      const target = event.target as Node
      if (!panelRef.current?.contains(target) && !host?.parentElement?.contains(target)) onClose()
    }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('keydown', escape)
    }
  }, [host, onClose])
  return host ? createPortal(<div ref={panelRef} style={style} className="agent-banner__details" role="region">{children}</div>, document.body) : null
}

function timestampMs(value?: number | null): number {
  if (!value || !Number.isFinite(value)) return 0
  return value < 10_000_000_000 ? value * 1_000 : value
}

function formatTimestamp(value?: number | null, locale = 'zh-CN'): string {
  const at = timestampMs(value)
  if (!at) return ''
  return new Intl.DateTimeFormat(locale, {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(new Date(at))
}

function taskTimestamp(task: AgentWorkStatusItem['tasks'][number]): number {
  return timestampMs(task.updatedAt ?? task.completedAt ?? task.startedAt ?? task.createdAt)
}

/** 读取当前看板 Agent 状态（走桌面 bridge）。 */
async function fetchAgentStatus(projectId: string): Promise<AgentWorkStatusPayload | null> {
  if (!window.oxlycDesktop?.kanban?.agentStatus) return null
  try {
    const payload = await window.oxlycDesktop.kanban.agentStatus(projectId)
    return payload.ok
      ? payload
      : { ok: false, agents: [], dbMtimeMs: -1, fetchedAt: Date.now(), warning: payload.warning }
  } catch {
    return null
  }
}

export function AgentWorkBanner({ onOpenBot, actions }: { onOpenBot?: (profile: string) => void; actions?: React.ReactNode } = {}): JSX.Element | null {
  const { i18n, t } = useTranslation()
  const [agents, setAgents] = React.useState<AgentWorkStatusItem[]>([])
  const [promptExports, setPromptExports] = React.useState<PromptExportStatusItem[]>([])
  const [runUsage, setRunUsage] = React.useState<CrewRunUsageHistory>({})
  const [botUsage, setBotUsage] = React.useState<DesktopBotUsage>()
  const [, setHasBoard] = React.useState<boolean | null>(null)
  const [, setError] = React.useState<string | null>(null)
  const [expanded, setExpanded] = React.useState<string | null>(null)
  const [detailsHost, setDetailsHost] = React.useState<HTMLDivElement | null>(null)
  const [stoppingTaskId, setStoppingTaskId] = React.useState<string | null>(null)
  const [acknowledgedProjects, setAcknowledgedProjects] = React.useState<Record<string, boolean>>({})
  const [actionError, setActionError] = React.useState<string | null>(null)
  const [projectId, setProjectId] = React.useState(() => getDesktopActiveProjectId())
  const taskEpoch = useProjectTaskHistoryState((state) => state.epochs[projectId] ?? 0)
  const resetting = useProjectTaskHistoryState((state) => state.resettingProjectId === projectId)
  const [clearedAt, setClearedAt] = React.useState<Record<string, number>>(() => {
    try {
      const parsed = JSON.parse(window.localStorage.getItem(CLEARED_AT_KEY) || '{}')
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, number>) : {}
    } catch {
      return {}
    }
  })

  const canRead = Boolean(window.oxlycDesktop?.kanban?.agentStatus)

  React.useEffect(() => subscribeDesktopActiveProjectIdChange(setProjectId), [])

  React.useEffect(() => {
    if (!canRead) return
    setAgents([])
    setPromptExports([])
    setRunUsage({})
    setBotUsage(undefined)
    setActionError(null)
    if (resetting) return
    let cancelled = false
    let polling = false
    let refreshPending = false
    let eventTimer: number | undefined

    const poll = async (): Promise<void> => {
      if (cancelled) return
      if (polling) { refreshPending = true; return }
      polling = true
      try {
      // 轻量探针：数据库没变就跳过真正的 CLI 读取（省 spawn）。
      if (window.oxlycDesktop?.kanban?.agentStatusMtime) {
        try {
          const mtime = await window.oxlycDesktop.kanban.agentStatusMtime()
          if (mtime < 0) {
            // 没有任务数据库也继续读取角色连通状态；五个角色必须始终可见。
            if (!cancelled) {
              setHasBoard(false)
              setPromptExports([])
              setError(null)
            }
          }
        } catch {
          /* 探针失败就继续走全量读取 */
        }
      }
      if (!projectId) {
        if (!cancelled) {
          setHasBoard(false)
          setAgents([])
          setPromptExports([])
          setRunUsage({})
          setBotUsage(undefined)
          setError(null)
        }
        return
      }
      const payload = await fetchAgentStatus(projectId)
      if (cancelled || !payload || taskEpoch !== (useProjectTaskHistoryState.getState().epochs[projectId] ?? 0)) return
      setHasBoard(true)
      setAgents(payload.agents)
      setPromptExports(payload.promptExports ?? [])
      setRunUsage(payload.runUsage ?? {})
      setBotUsage(payload.botUsage)
      setError(payload.warning ?? null)
      } finally {
        polling = false
        if (refreshPending && !cancelled) {
          refreshPending = false
          scheduleRefresh()
        }
      }
    }

    // Native BOT turns do not touch kanban.db. Refresh from their real runtime
    // events, coalescing deltas; the backend reuses its cached board snapshot.
    const scheduleRefresh = () => {
      if (cancelled || eventTimer !== undefined) return
      eventTimer = window.setTimeout(() => { eventTimer = undefined; void poll() }, 250)
    }
    const unsubscribeBot = window.oxlycDesktop?.bots?.onDesktopEvent?.((value) => {
      if (!value || typeof value !== 'object') return
      const event = value as { projectId?: string }
      if (event.projectId === projectId) scheduleRefresh()
    })

    void poll()
    const id = window.setInterval(poll, POLL_MS)
    return () => {
      cancelled = true
      window.clearInterval(id)
      window.clearTimeout(eventTimer)
      unsubscribeBot?.()
    }
  }, [canRead, projectId, taskEpoch, resetting])

  const locale = i18n.resolvedLanguage || 'zh-CN'
  const promptExportErrorText = (error: string): string => {
    const contract = parsePromptExportContractError(error)
    if (!contract) return error
    const issues = contract.issues
      .map((issue) => [
        `${issue.category === 'contract' ? '契约问题' : issue.category === 'system' ? '系统问题' : '内容问题'}：${issue.code}`,
        `位置 ${issue.path}${issue.taskId ? ` #${issue.taskId}` : ''}`,
        issue.expected ? `期望 ${issue.expected}` : '',
        issue.actual ? `实际 ${issue.actual}` : '',
        issue.autoRework === false ? '未启动自动返工' : '',
      ].filter(Boolean).join('｜'))
      .join('; ')
    const remaining = contract.total - contract.issues.length
    return t('agentBanner.promptExport.contractBlocked', {
      issues: remaining > 0
        ? `${issues}; ${t('agentBanner.promptExport.moreIssues', { count: remaining })}`
        : issues,
    })
  }
  const displayAgents = withIdleCrewRoster(agents, t).map((item) => {
    const cutoff = clearedAt[item.assignee] || 0
    const tasks = item.tasks.filter((task) => task.status === 'running' || taskTimestamp(task) > cutoff)
    const events = (item.diagnostic?.events || []).filter((event) => event.at > cutoff)
    const hasBlocked = tasks.some((task) => task.status === 'blocked')
    const hasDone = tasks.some((task) => task.status === 'done' || task.status === 'archived')
    // Without an explicit history clear, the backend status remains authoritative even if task details are absent.
    const status: AgentWorkStatusItem['status'] =
      item.status === 'working' || !cutoff ? item.status : hasBlocked ? 'blocked' : hasDone ? 'done' : 'idle'
    const phase = status === 'idle' || status === 'done'
      ? status
      : item.diagnostic?.phase ?? (status === 'working' ? 'running' : 'blocked')
    return {
      ...item,
      status,
      tasks,
      diagnostic: item.diagnostic ? { ...item.diagnostic, phase, events } : undefined,
      cutoff,
    }
  })
  const totalUsage = botUsage?.totalTokens ?? runUsage.current?.totalTokens ?? 0
  const totalAvailable = botUsage ? botUsage.available !== false : Boolean(runUsage.current && runUsage.current.available !== false)
  const totalDelta = botUsage ? 0 : runUsage.current?.deltaTokens ?? 0
  const usageLabel = t(botUsage ? 'agentBanner.tokens.botTotal' : 'agentBanner.tokens.currentRun')
  const usageHint = botUsage ? t('agentBanner.tokens.botTotalHint') : ''
  const promptExportSummary = summarizePromptExports(promptExports)
  const taskTitles = new Map(agents.flatMap((agent) => agent.tasks.map((task) => [task.id, task.title] as const)))
  const expandedAgent = displayAgents.find((item) => item.assignee === expanded)
  const expandedEvents = expandedAgent?.diagnostic?.events ?? []
  const timelineScrollRef = React.useRef<HTMLDivElement>(null)
  useChatAutoScroll({
    scrollRef: timelineScrollRef,
    messages: expandedEvents.map((event) => ({ id: event.id, role: 'activity', content: event.summary })),
    contextKey: `agent-banner:${expanded ?? 'closed'}`,
    activityKey: expandedEvents.at(-1)?.id ?? '',
    disabled: !expandedAgent,
  })

  const clearHistory = (assignee: string): void => {
    const next = { ...clearedAt, [assignee]: Date.now() }
    setClearedAt(next)
    try {
      window.localStorage.setItem(CLEARED_AT_KEY, JSON.stringify(next))
    } catch {
      /* storage unavailable */
    }
  }

  const stopTask = async (item: AgentWorkStatusItem): Promise<void> => {
    const task = item.workSource === 'bot' ? undefined : item.tasks.find((candidate) => candidate.status === 'running')
    if (!window.oxlycDesktop?.kanban?.stopTask) return
    const actionId = task?.id || `${item.assignee}:foreground`
    setStoppingTaskId(actionId)
    setActionError(null)
    try {
      const result = await window.oxlycDesktop.kanban.stopTask({
        boardId: task?.boardId,
        taskId: task?.id,
        projectId: task?.projectId || item.activeProjectId,
        assignee: item.assignee,
        expectedRunId: task?.currentRunId ?? undefined,
      })
      if (!result.ok) throw new Error(result.error || t('agentBanner.actions.stopFailed'))
      const refreshed = await fetchAgentStatus(projectId)
      if (refreshed?.ok) {
        setAgents(refreshed.agents)
        setRunUsage(refreshed.runUsage ?? {})
        setBotUsage(refreshed.botUsage)
      }
    } catch (error) {
      setActionError(error instanceof Error ? error.message : t('agentBanner.actions.stopFailed'))
      setExpanded(item.assignee)
    } finally {
      setStoppingTaskId(null)
    }
  }

  // 打开项目时五个角色始终可见；没有 Board 只表示尚无任务，不再隐藏运行可观测入口。
  if (!canRead || !projectId) return actions || projectId ? <div className="flex min-h-10 shrink-0 items-center justify-end gap-2 border-b border-workbench-border px-2">{projectId ? <ProjectBoardButton projectId={projectId} /> : null}{actions}</div> : null

  return (
    <div
      className={cn(
        'agent-banner',
        'relative select-none',
        'border-b border-workbench-border bg-workbench-surface-soft text-workbench-muted',
        'text-caption',
      )}
      role="status"
      aria-label={t('agentBanner.label')}
    >
      <div className="flex min-w-0 items-center">
      <div className="shrink-0 pl-2"><ProjectBoardButton projectId={projectId} /></div>
      <div className="agent-banner__strip flex-1" role="group" aria-label={t('agentBanner.label')} tabIndex={0}>
      {displayAgents.map((item) => {
        const state = visualState(item)
        const isWorking = state === 'working' || state === 'otherProject'
        const isBlocked = state === 'error'
        const isDone = state === 'done' || state === 'responded'
        const isOtherProject = state === 'otherProject'
        const isA2a = state === 'a2a'
        const isOffline = state === 'offline'
        const animatedWork = isAnimatedWork(state)
        const phase = item.diagnostic?.phase
        const stateLabel = item.botLabel || (state === 'working' && phase && ['thinking', 'running', 'tool', 'waiting'].includes(phase)
          ? t(`settings.workAnimation.${phase}`)
          : t(`agentBanner.state.${state}`))
        const tokenCount = item.usage?.totalTokens ?? 0
        const usageAvailable = Boolean(item.usage && item.usage.available !== false)
        const showState = animatedWork || isBlocked || isOffline || tokenCount <= 0
        const activeTask = item.workSource === 'bot' ? undefined : item.tasks.find((task) => task.status === 'running')
        const hasActiveWork = Boolean(activeTask) || item.status === 'working' || item.activity === 'a2a'
        const stopActionId = activeTask?.id || `${item.assignee}:foreground`
        return (
          <span className="agent-banner__role" key={item.assignee}>
            <button
              type="button"
              className={cn(
                'inline-flex shrink-0 items-center gap-1.5 rounded-pill px-2 py-0.5 transition-colors',
                'hover:bg-workbench-surface-solid focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-workbench-accent',
                isWorking && 'bg-workbench-accent-soft text-workbench-ink',
                isOtherProject && 'bg-oxlyc-warning/10 text-oxlyc-warning',
                isBlocked && 'bg-workbench-danger-soft text-workbench-danger',
                isDone && 'bg-workbench-success-soft text-workbench-success',
                isA2a && 'bg-oxlyc-accent-soft text-oxlyc-accent',
                isOffline && 'bg-workbench-surface-solid text-workbench-muted opacity-70',
                !isWorking && !isBlocked && !isDone && !isA2a && !isOffline && 'bg-workbench-surface-solid text-workbench-muted',
              )}
              aria-expanded={expanded === item.assignee}
              title={`${item.displayName} · ${stateLabel} · ${usageAvailable ? `${formatTokens(tokenCount)} Token (${tokenCount.toLocaleString()})` : 'Token —'}${(item.usage?.deltaTokens ?? 0) > 0 ? ` · +${formatTokens(item.usage?.deltaTokens)}` : ''}${botUsage?.roles[item.assignee] ? ` · ${usageHint}` : ''}`}
              onClick={() => setExpanded((current) => (current === item.assignee ? null : item.assignee))}
            >
              {isOffline ? (
                <IconPlugConnectedX size={12} stroke={1.8} aria-hidden="true" />
              ) : animatedWork ? (
                phase === 'waiting' ? <SemanticDotIcon kind="coffee" size={16} autoplay /> : <WorkDotMatrix size={16} autoplay />
              ) : isBlocked ? (
                <IconAlertCircle size={12} stroke={2} aria-hidden="true" />
              ) : isDone ? (
                <SemanticDotIcon kind="done" size={16} />
              ) : (
                <span className="inline-flex h-1.5 w-1.5 rounded-full bg-workbench-border-strong" aria-hidden="true" />
              )}
              <span className="agent-banner__name font-medium">{item.displayName}</span>
              {showState ? <span className="opacity-70">{stateLabel}</span> : null}
              {(animatedWork || usageAvailable) ? (
                <span className="agent-banner__tokens font-mono text-micro opacity-75">
                  {usageAvailable ? formatTokens(tokenCount) : '—'}
                </span>
              ) : null}
              <IconChevronDown
                size={11}
                className={cn('transition-transform', expanded === item.assignee && 'rotate-180')}
              />
            </button>
            {hasActiveWork && item.botCanStop !== false ? (
              <button
                type="button"
                className="inline-flex shrink-0 items-center gap-1 rounded-pill bg-workbench-danger px-2 py-0.5 text-micro text-white hover:opacity-90 disabled:opacity-50"
                disabled={stoppingTaskId !== null}
                title={`${item.displayName} · ${t('agentBanner.actions.stop')}`}
                aria-label={`${item.displayName} · ${t('agentBanner.actions.stop')}`}
                onClick={() => void stopTask(item)}
              >
                {stoppingTaskId === stopActionId ? (
                  <WorkDotMatrix size={14} autoplay />
                ) : (
                  <IconPlayerStop size={12} aria-hidden="true" />
                )}
                {t('agentBanner.actions.stop')}
              </button>
            ) : null}
            {expanded === item.assignee ? (
              <BannerDetails host={detailsHost} onClose={() => setExpanded(null)}>
              <div className="order-last w-full rounded-lg border border-workbench-border bg-workbench-surface-solid p-3 text-caption text-workbench-ink shadow-sm">
                <div className="mb-2 flex items-center justify-between gap-3">
                  <div>
                    <strong>
                      {item.displayName} · {t('agentBanner.details')}
                    </strong>
                    <div className="mt-0.5 text-micro font-normal text-workbench-muted">
                      {isOtherProject
                        ? t('agentBanner.otherProjectHint', { project: item.activeProjectName || item.activeProjectId || '-' })
                        : t('agentBanner.readOnlyHint')}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-workbench-muted">
                      {item.botLabel || t(`agentBanner.phases.${item.diagnostic?.phase ?? item.status}`)}
                    </span>
                    {onOpenBot && item.workSource === 'bot' && !isOtherProject ? (
                      <button type="button" className="rounded-md border border-workbench-border px-2 py-1 text-micro hover:bg-workbench-surface-soft"
                        onClick={() => { onOpenBot(item.assignee); setExpanded(null) }}>{uiText('openRoleConversation')}</button>
                    ) : null}
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 rounded-md border border-workbench-border px-2 py-1 text-micro text-workbench-muted hover:bg-workbench-surface-soft hover:text-workbench-ink"
                      onClick={() => clearHistory(item.assignee)}
                    >
                      <IconTrash size={12} aria-hidden="true" />
                      {t('agentBanner.clearHistory')}
                    </button>
                  </div>
                </div>
                {item.usage && usageAvailable ? (
                  <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md border border-workbench-border bg-workbench-surface-soft px-2 py-1.5 font-mono text-micro">
                    <span>{t('agentBanner.tokens.input')}: {item.usage.inputTokens.toLocaleString()}</span>
                    <span>{t('agentBanner.tokens.output')}: {item.usage.outputTokens.toLocaleString()}</span>
                    <span>{t('agentBanner.tokens.total')}: {item.usage.totalTokens.toLocaleString()} {uiText('token')}</span>
                    {botUsage?.roles[item.assignee] && <span className="w-full text-workbench-muted">{usageHint}</span>}
                    {(item.usage.deltaTokens ?? 0) > 0 ? <span className="text-workbench-accent">+{formatTokens(item.usage.deltaTokens)}</span> : null}
                  </div>
                ) : null}
                <div className="grid gap-1.5">
                  {item.diagnostic?.latestActivity ? (
                    <div className="rounded-md bg-workbench-surface-soft px-2 py-2" aria-live="polite">
                      {item.diagnostic.latestActivity}
                    </div>
                  ) : null}
                  {item.tasks.slice(0, 4).map((task) => (
                    <div key={task.id} className="rounded-md bg-workbench-surface-soft px-2 py-1.5">
                      <div className="font-medium">{task.title}</div>
                      {task.deliveryDiagnostic || task.waitingReason ? (
                        <div className={cn('mt-1 whitespace-pre-wrap text-caption', task.deliveryDiagnostic?.stopped ? 'text-workbench-danger' : 'text-workbench-muted')}>
                          {task.deliveryDiagnostic?.summary ?? task.waitingReason}
                        </div>
                      ) : null}
                      <div className="mt-0.5 font-mono text-micro text-workbench-muted">
                        {t('agentBanner.taskId')}: {task.id} · {t('agentBanner.taskStatus')}: {task.status}
                        {task.projectName || task.projectId ? ` · ${t('agentBanner.project')}: ${task.projectName || task.projectId}` : ''}
                        {taskTimestamp(task) ? ` · ${formatTimestamp(taskTimestamp(task), locale)}` : ''}
                      </div>
                      {task.usage?.totalTokens ? (
                        <div className="mt-0.5 font-mono text-micro text-workbench-muted">
                          {t('agentBanner.tokens.unit')}: {formatTokens(task.usage.totalTokens)}
                          {(task.usage.deltaTokens ?? 0) > 0 ? ` (+${formatTokens(task.usage.deltaTokens)})` : ''}
                        </div>
                      ) : null}
                    </div>
                  ))}
                  {isOtherProject ? (
                    <div className="flex flex-wrap items-center gap-2 py-1">
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 rounded-md border border-workbench-border px-2 py-1 text-micro hover:bg-workbench-surface-soft"
                        onClick={() => setAcknowledgedProjects((current) => ({ ...current, [item.assignee]: true }))}
                      >
                        <IconPlayerPlay size={12} aria-hidden="true" />
                        {acknowledgedProjects[item.assignee]
                          ? t('agentBanner.actions.continuing')
                          : t('agentBanner.actions.continue')}
                      </button>
                    </div>
                  ) : null}
                  {actionError && expanded === item.assignee ? (
                    <div className="rounded-md bg-workbench-danger-soft px-2 py-1.5 text-workbench-danger">{actionError}</div>
                  ) : null}
                  <div className="mt-1 font-medium">{t('agentBanner.timeline')}</div>
                  {(item.diagnostic?.events || []).length ? (
                    <div ref={timelineScrollRef} className="grid max-h-56 gap-1 overflow-y-auto rounded-md border border-workbench-border p-2">
                      {(item.diagnostic?.events || []).map((event) => (
                        <div key={event.id} className="flex gap-2 text-micro leading-5">
                          <span className="inline-flex min-w-[70px] items-center gap-1 font-mono text-workbench-muted">
                            <IconClock size={11} aria-hidden="true" />
                            {formatTimestamp(event.at, locale)}
                          </span>
                          <span
                            className={cn(
                              event.kind === 'error' && 'text-workbench-danger',
                              event.kind === 'reply' && 'text-workbench-success',
                            )}
                          >
                            {event.kind === 'error' ? <AgentErrorText error={event.summary} /> : event.summary}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="rounded-md bg-workbench-surface-soft px-2 py-1.5 text-workbench-muted">
                      {t('agentBanner.noActivity')}
                    </div>
                  )}
                  {item.diagnostic?.lastError && (item.diagnostic.lastErrorAt || 0) > item.cutoff
                    && !item.tasks.some(task => task.deliveryDiagnostic?.summary === item.diagnostic?.lastError) ? (
                    <div className="rounded-md bg-workbench-danger-soft px-2 py-1.5 text-workbench-danger">
                      <div className="mb-0.5 flex items-center justify-between gap-2">
                        <span className="font-medium">{t('agentBanner.latestError')}</span>
                        <span className="font-mono text-micro opacity-70">
                          {formatTimestamp(item.diagnostic.lastErrorAt, locale)}
                        </span>
                      </div>
                      <AgentErrorText error={item.diagnostic.lastError} />
                    </div>
                  ) : null}
                </div>
              </div>
              </BannerDetails>
            ) : null}
          </span>
        )
      })}

      {promptExports.length > 0 ? (
        <>
          <button
            type="button"
            className={cn(
              'inline-flex shrink-0 items-center gap-1.5 rounded-pill px-2 py-0.5 transition-colors',
              'hover:bg-workbench-surface-solid focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-workbench-accent',
              promptExportSummary.state === 'saved' && 'bg-workbench-success-soft text-workbench-success',
              promptExportSummary.state === 'retrying' && 'bg-workbench-accent-soft text-workbench-ink',
              promptExportSummary.state === 'blocked' && 'bg-workbench-danger-soft text-workbench-danger',
            )}
            aria-expanded={expanded === PROMPT_EXPORT_PANEL_ID}
            onClick={() =>
              setExpanded((current) => (current === PROMPT_EXPORT_PANEL_ID ? null : PROMPT_EXPORT_PANEL_ID))
            }
          >
            {promptExportSummary.state === 'saved' ? (
              <IconCheck size={12} stroke={2} aria-hidden="true" />
            ) : promptExportSummary.state === 'blocked' ? (
              <IconAlertCircle size={12} stroke={2} aria-hidden="true" />
            ) : (
              <IconClock size={12} stroke={2} aria-hidden="true" />
            )}
            <span className="font-medium">{t('agentBanner.promptExport.label')}</span>
            <span className="opacity-70">
              {t(`agentBanner.promptExport.summary.${promptExportSummary.state}`, {
                count: promptExportSummary.count,
              })}
            </span>
            <IconChevronDown
              size={11}
              className={cn('transition-transform', expanded === PROMPT_EXPORT_PANEL_ID && 'rotate-180')}
            />
          </button>

          {expanded === PROMPT_EXPORT_PANEL_ID ? (
            <BannerDetails host={detailsHost} onClose={() => setExpanded(null)}>
            <div className="order-last w-full rounded-lg border border-workbench-border bg-workbench-surface-solid p-3 text-caption text-workbench-ink shadow-sm">
              <div className="mb-2">
                <strong>{t('agentBanner.promptExport.details')}</strong>
                <div className="mt-0.5 text-micro font-normal text-workbench-muted">
                  {t('agentBanner.promptExport.readOnlyHint')}
                </div>
              </div>
              <div className="grid max-h-80 gap-2 overflow-y-auto">
                {promptExports.map((promptExport) => (
                  <div
                    key={`${promptExport.boardId}:${promptExport.taskId}`}
                    className="rounded-md bg-workbench-surface-soft px-2 py-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium">
                        {taskTitles.get(promptExport.taskId) ?? t('agentBanner.promptExport.finalTask')}
                      </span>
                      <span className="font-mono text-micro text-workbench-muted">
                        {promptExport.taskId} · {formatTimestamp(promptExport.updatedAt, locale)}
                      </span>
                    </div>
                    {promptExport.state === 'blocked' && promptExport.lastError ? (
                      <div className="mt-1.5 rounded-md bg-workbench-danger-soft px-2 py-1.5 text-workbench-danger">
                        {promptExportErrorText(promptExport.lastError)}
                      </div>
                    ) : null}
                    {promptExport.state === 'retrying' && promptExport.nextRetryAt ? (
                      <div className="mt-1 text-micro text-workbench-muted">
                        {t('agentBanner.promptExport.nextRetry', {
                          time: formatTimestamp(promptExport.nextRetryAt, locale),
                        })}
                      </div>
                    ) : null}
                    <div className="mt-1.5 grid gap-1.5">
                      {(['project', 'desktop'] as const).map((kind) => {
                        const destination = promptExport.destinations[kind]
                        return (
                          <div
                            key={kind}
                            className="rounded-md border border-workbench-border bg-workbench-surface-solid px-2 py-1.5"
                          >
                            <div className="flex items-center gap-1.5">
                              {destination.state === 'saved' ? (
                                <IconCheck size={12} className="text-workbench-success" stroke={2} aria-hidden="true" />
                              ) : destination.state === 'blocked' ? (
                                <IconAlertCircle
                                  size={12}
                                  className="text-workbench-danger"
                                  stroke={2}
                                  aria-hidden="true"
                                />
                              ) : (
                                <IconClock size={12} stroke={2} aria-hidden="true" />
                              )}
                              <span className="font-medium">{t(`agentBanner.promptExport.destination.${kind}`)}</span>
                              <span
                                className={cn(
                                  'text-micro',
                                  destination.state === 'saved' && 'text-workbench-success',
                                  destination.state === 'blocked' && 'text-workbench-danger',
                                  destination.state === 'retrying' && 'text-workbench-muted',
                                )}
                              >
                                {t(`agentBanner.promptExport.state.${destination.state}`)}
                              </span>
                            </div>
                            <div
                              className="mt-0.5 break-all font-mono text-micro text-workbench-muted"
                              title={destination.path ?? undefined}
                            >
                              {destination.path ?? t('agentBanner.promptExport.pathUnavailable')}
                            </div>
                            {destination.state === 'retrying' && destination.error ? (
                              <div className="mt-0.5 text-micro text-workbench-danger">{destination.error}</div>
                            ) : null}
                          </div>
                        )
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
            </BannerDetails>
          ) : null}
        </>
      ) : null}
      </div>
      <span className="agent-banner__total agent-banner__tokens inline-flex shrink-0 items-center gap-1 px-2 py-0.5 font-mono text-micro text-workbench-muted"
        title={uiText('tokens', { value1: usageLabel, value2: totalAvailable ? totalUsage.toLocaleString() : '—', value3: usageHint ? ` · ${usageHint}` : '', value4: !botUsage && runUsage.previous ? ` · ${t('agentBanner.tokens.previousRun')}: ${formatTokens(runUsage.previous.totalTokens)}` : '', value5: totalDelta > 0 ? ` · +${formatTokens(totalDelta)}` : '' })}>
        {usageLabel}: {totalAvailable ? formatTokens(totalUsage) : '—'}
      </span>
      {actions ? <div className="ml-auto flex shrink-0 items-center border-l border-workbench-border px-2">{actions}</div> : null}
      </div>
      <div ref={setDetailsHost} className="agent-banner__details-anchor" />
    </div>
  )
}
