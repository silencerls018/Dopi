import { uiText } from '../../../electron/i18n/uiText'
import { ProjectBoardButton } from './ProjectBoardButton'
import React from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import {
  IconAlertCircle,
  IconCheck,
  IconChevronDown,
  IconClock,
  IconMessageCircle,
  IconPlayerStop,
  IconPlugConnectedX,
} from '@tabler/icons-react'
import { cn } from '../../utils/cn'
import { SemanticDotIcon } from '../../ui/animation/SemanticDotIcon'
import { WorkDotMatrix } from '../../ui/animation/WorkDotMatrix'
import { formatTokens, isAnimatedWork, visualState } from './agentBannerPresentation'
import { AgentWorkDetails } from './AgentWorkDetails'
import { formatTimestamp, historyKey, roleHistory, visibleRole } from './agentWorkHistory'
import type { AgentWorkStatus as AgentWorkStatusItem } from '../../../electron/shared/agentWork'
import './agentWorkBanner.css'
import type { DesktopBotUsage } from '../../../electron/shared/desktopBotUsage'
import { useProjectTaskHistoryState } from '../project/projectTaskHistoryState'
import { getDesktopActiveProjectId, subscribeDesktopActiveProjectIdChange } from '../../desktop/activeProject'
import {
  parsePromptExportContractError,
  summarizePromptExports,
  type PromptExportStatusItem,
} from './promptExportStatusView'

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
const CLEARED_AT_KEY = 'oxlyc.agent-work-banner.cleared-at.v2'
const PROMPT_EXPORT_PANEL_ID = '__prompt-export__'

function BannerDetails({ host, children, onClose }: { host: HTMLDivElement | null; children: React.ReactNode; onClose: () => void }): React.ReactPortal | null {
  const panelRef = React.useRef<HTMLDivElement>(null)
  const [style, setStyle] = React.useState<React.CSSProperties>({ visibility: 'hidden' })
  React.useLayoutEffect(() => {
    if (!host) return
    const place = () => {
      const rect = host.getBoundingClientRect()
      const margin = 12
      const trigger = host.parentElement?.querySelector('.agent-banner__role-button[aria-expanded="true"]')
      const left = trigger?.getBoundingClientRect().left ?? rect.left + 16
      const width = Math.min(trigger ? 540 : 720, window.innerWidth - margin * 2)
      const top = Math.min(rect.bottom + 6, window.innerHeight - margin)
      setStyle({ left: Math.max(margin, Math.min(left, window.innerWidth - width - margin)), top, width, maxHeight: Math.max(0, window.innerHeight - top - margin) })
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

export function AgentWorkBanner({ onOpenBot, onOpenSession, actions }: {
  onOpenBot?: (profile: string) => void
  onOpenSession?: (profile: string, sessionId: string) => void
  actions?: React.ReactNode
} = {}): JSX.Element | null {
  const { i18n, t } = useTranslation()
  const [agents, setAgents] = React.useState<AgentWorkStatusItem[]>([])
  const [promptExports, setPromptExports] = React.useState<PromptExportStatusItem[]>([])
  const [runUsage, setRunUsage] = React.useState<CrewRunUsageHistory>({})
  const [botUsage, setBotUsage] = React.useState<DesktopBotUsage>()
  const [expanded, setExpanded] = React.useState<string | null>(null)
  const [detailsHost, setDetailsHost] = React.useState<HTMLDivElement | null>(null)
  const [stoppingTaskId, setStoppingTaskId] = React.useState<string | null>(null)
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

  React.useLayoutEffect(() => {
    if (!canRead) return
    setExpanded(null)
    setAgents([])
    setPromptExports([])
    setRunUsage({})
    setBotUsage(undefined)
    setActionError(null)
    if (resetting || !projectId) return
    let cancelled = false
    let polling = false
    let refreshPending = false
    let eventTimer: number | undefined

    const poll = async (): Promise<void> => {
      if (cancelled) return
      if (polling) { refreshPending = true; return }
      polling = true
      try {
        const payload = await fetchAgentStatus(projectId)
        if (cancelled || !payload || taskEpoch !== (useProjectTaskHistoryState.getState().epochs[projectId] ?? 0)) return
        setAgents(payload.agents)
        setPromptExports(payload.promptExports ?? [])
        setRunUsage(payload.runUsage ?? {})
        setBotUsage(payload.botUsage)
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
  const displayAgents = withIdleCrewRoster(agents, t).map(item => {
    const visible = visibleRole(item, clearedAt[historyKey(projectId, item.assignee)] || 0)
    const hidden = visible.tasks.length < item.tasks.length || (visible.botWork?.length ?? 0) < (item.botWork?.length ?? 0)
      || (visible.diagnostic?.events?.length ?? 0) < (item.diagnostic?.events?.length ?? 0)
      || Boolean((item.diagnostic?.lastError && !visible.diagnostic?.lastError) || (item.diagnostic?.latestActivity && !visible.diagnostic?.latestActivity))
    return { ...visible, hidden }
  })
  const roleName = (profile: string) => displayAgents.find(agent => agent.assignee === profile)?.displayName || profile
  const totalUsage = botUsage?.totalTokens ?? runUsage.current?.totalTokens ?? 0
  const totalAvailable = botUsage ? botUsage.available !== false : Boolean(runUsage.current && runUsage.current.available !== false)
  const totalDelta = botUsage ? 0 : runUsage.current?.deltaTokens ?? 0
  const usageLabel = t(botUsage ? 'agentBanner.tokens.botTotal' : 'agentBanner.tokens.currentRun')
  const usageHint = botUsage ? t('agentBanner.tokens.botTotalHint') : ''
  const promptExportSummary = summarizePromptExports(promptExports)
  const taskTitles = new Map(agents.flatMap((agent) => agent.tasks.map((task) => [task.id, task.title] as const)))
  const setHistoryHidden = (assignee: string, hidden: boolean): void => {
    const key = historyKey(projectId, assignee)
    const next = { ...clearedAt }
    if (hidden) {
      next[key] = Date.now()
      setExpanded(null)
    } else delete next[key]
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
      if (refreshed?.ok && getDesktopActiveProjectId() === projectId && taskEpoch === (useProjectTaskHistoryState.getState().epochs[projectId] ?? 0)) {
        setAgents(refreshed.agents)
        setRunUsage(refreshed.runUsage ?? {})
        setBotUsage(refreshed.botUsage)
      }
    } catch (error) {
      if (getDesktopActiveProjectId() !== projectId) return
      setActionError(error instanceof Error ? error.message : t('agentBanner.actions.stopFailed'))
      setExpanded(item.assignee)
    } finally {
      setStoppingTaskId(null)
    }
  }

  if (!canRead || !projectId) return actions || projectId ? <div className="flex min-h-10 shrink-0 items-center justify-end gap-2 border-b border-workbench-border px-2">{projectId ? <ProjectBoardButton projectId={projectId} /> : null}{actions}</div> : null

  return (
    <div
      className={cn(
        'agent-banner',
        'relative select-none',
        'border-b border-workbench-border bg-workbench-surface text-workbench-muted',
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
        const isDone = state === 'done'
        const isOtherProject = state === 'otherProject'
        const isA2a = state === 'a2a'
        const isOffline = state === 'offline'
        const animatedWork = isAnimatedWork(state)
        const phase = item.diagnostic?.phase
        const stateLabel = (locale.startsWith('zh') && item.botLabel) || (state === 'working' && phase && ['thinking', 'running', 'tool', 'waiting'].includes(phase)
          ? t(`settings.workAnimation.${phase}`)
          : t(`agentBanner.state.${state}`))
        const tokenCount = item.usage?.totalTokens ?? 0
        const usageAvailable = Boolean(item.usage && item.usage.available !== false)
        const showState = animatedWork || isBlocked || isOffline || state === 'responded' || tokenCount <= 0
        const history = roleHistory(item)
        const hasDetails = Boolean(history.rows.length || history.events.length || item.hidden || isOtherProject || (usageAvailable && tokenCount > 0)
          || (onOpenBot && item.workSource === 'bot') || (actionError && expanded === item.assignee))
        const activeTask = item.workSource === 'bot' ? undefined : item.tasks.find((task) => task.status === 'running')
        const hasActiveWork = Boolean(activeTask) || item.status === 'working' || item.activity === 'a2a'
        const stopActionId = activeTask?.id || `${item.assignee}:foreground`
        const stopping = stoppingTaskId === stopActionId
        return (
          <span className="agent-banner__role" key={item.assignee}>
            <button
              type="button"
              className={cn(
                'agent-banner__role-button inline-flex shrink-0 items-center gap-1.5 px-2 py-0.5 transition-colors',
                isWorking && 'bg-workbench-accent-soft text-workbench-ink',
                isOtherProject && 'bg-oxlyc-warning/10',
                isBlocked && 'bg-workbench-danger-soft',
                isDone && 'bg-workbench-success-soft',
                isA2a && 'bg-oxlyc-accent-soft text-oxlyc-accent',
                isOffline && 'text-workbench-muted',
              )}
              data-state={state}
              disabled={!hasDetails}
              aria-expanded={hasDetails ? expanded === item.assignee : undefined}
              title={`${item.displayName} · ${stateLabel} · ${usageAvailable ? `${formatTokens(tokenCount)} Token (${tokenCount.toLocaleString()})` : 'Token —'}${(item.usage?.deltaTokens ?? 0) > 0 ? ` · +${formatTokens(item.usage?.deltaTokens)}` : ''}${botUsage?.roles[item.assignee] ? ` · ${usageHint}` : ''}`}
              onClick={() => {
                setActionError(null)
                setExpanded(current => current === item.assignee ? null : item.assignee)
              }}
            >
              {isOffline ? (
                <IconPlugConnectedX size={12} stroke={1.8} aria-hidden="true" />
              ) : animatedWork ? (
                phase === 'waiting'
                  ? <SemanticDotIcon kind="coffee" size={16} active={!stopping} autoplay />
                  : <WorkDotMatrix size={20} active={!stopping} autoplay />
              ) : isBlocked ? (
                <IconAlertCircle size={12} stroke={2} aria-hidden="true" />
              ) : state === 'responded' ? (
                <IconMessageCircle size={14} aria-hidden="true" />
              ) : isDone ? (
                <SemanticDotIcon kind="done" size={16} />
              ) : (
                <span className="inline-flex h-1.5 w-1.5 rounded-full bg-workbench-border-strong" aria-hidden="true" />
              )}
              <span className="agent-banner__name font-medium">{item.displayName}</span>
              {showState ? <span className="agent-banner__state">{stateLabel}</span> : null}
              {(animatedWork || (usageAvailable && tokenCount > 0)) ? (
                <span className="agent-banner__tokens font-mono text-micro opacity-75">
                  {usageAvailable ? formatTokens(tokenCount) : '—'}
                </span>
              ) : null}
              {hasDetails && <IconChevronDown
                size={11}
                className={cn('transition-transform', expanded === item.assignee && 'rotate-180')}
              />}
            </button>
            {hasActiveWork && item.botCanStop !== false ? (
              <button
                type="button"
                className="agent-banner__stop inline-flex shrink-0 items-center gap-1 rounded-pill px-2 py-0.5 text-micro hover:opacity-90 disabled:opacity-50"
                disabled={stoppingTaskId !== null}
                title={`${item.displayName} · ${t('agentBanner.actions.stop')}`}
                aria-label={`${item.displayName} · ${t('agentBanner.actions.stop')}`}
                onClick={() => void stopTask(item)}
              >
                <span className="grid size-4 shrink-0 place-items-center" aria-hidden="true">
                  {stopping ? <WorkDotMatrix size={16} autoplay /> : <IconPlayerStop size={12} />}
                </span>
                {t('agentBanner.actions.stop')}
              </button>
            ) : null}
            {expanded === item.assignee ? (
              <BannerDetails host={detailsHost} onClose={() => setExpanded(null)}>
                <AgentWorkDetails
                  item={item} history={history} roleName={roleName}
                  usageHint={botUsage?.roles[item.assignee] ? usageHint : undefined}
                  actionError={actionError} onOpenBot={onOpenBot} onOpenSession={onOpenSession}
                  onHide={() => setHistoryHidden(item.assignee, true)} onClose={() => setExpanded(null)}
                  onRestore={item.hidden ? () => setHistoryHidden(item.assignee, false) : undefined}
                />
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
