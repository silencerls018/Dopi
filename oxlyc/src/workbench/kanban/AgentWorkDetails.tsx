import React from 'react'
import { IconArrowUpRight, IconCheck, IconChevronDown, IconCopy, IconEyeOff, IconX } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { uiText } from '../../../electron/i18n/uiText'
import type { AgentBotWork, AgentTaskDetail, AgentWorkStatus } from '../../../electron/shared/agentWork'
import { copyTextToClipboard } from '../../utils/copyTextToClipboard'
import { cn } from '../../utils/cn'
import { AgentErrorText } from './AgentErrorText'
import { formatTokens } from './agentBannerPresentation'
import { formatTimestamp, type roleHistory } from './agentWorkHistory'

type OpenSession = (profile: string, sessionId: string) => void
type DetailsProps = {
  item: AgentWorkStatus
  history: ReturnType<typeof roleHistory>
  roleName: (profile: string) => string
  usageHint?: string
  actionError: string | null
  onOpenSession?: OpenSession
  onOpenBot?: (profile: string) => void
  onHide: () => void
  onRestore?: () => void
  onClose: () => void
}

function CopyReply({ reply, excerpt }: { reply: string; excerpt?: boolean }) {
  const { t } = useTranslation()
  const [feedback, setFeedback] = React.useState<'copied' | 'copyFailed'>()
  React.useEffect(() => {
    if (!feedback) return
    const timer = window.setTimeout(() => setFeedback(undefined), 1800)
    return () => window.clearTimeout(timer)
  }, [feedback])
  return <button type="button" className="agent-banner__action" aria-live="polite" onClick={async () => {
    const copied = await copyTextToClipboard(reply).catch(() => false)
    setFeedback(copied ? 'copied' : 'copyFailed')
  }}>
    {feedback === 'copied' ? <IconCheck size={13} /> : <IconCopy size={13} />}
    {t(`agentBanner.history.${feedback || (excerpt ? 'copyExcerpt' : 'copy')}`)}
  </button>
}

function botState(work: AgentBotWork) {
  if (work.outcome === 'responded') return 'state.responded'
  if (work.outcome === 'error') return 'history.failed'
  if (work.outcome === 'stopped') return 'history.stopped'
  if (work.phase === 'blocked') return 'history.blocked'
  if (!work.busy) return 'history.unanswered'
  if (work.state && ['queued', 'model', 'retrying'].includes(work.state)) return `history.${work.state}`
  return work.phase === 'tool' ? 'phases.tool' : 'phases.running'
}

function boardState(task: AgentTaskDetail) {
  if (task.deliveryDiagnostic?.stopped || ['cancelled', 'canceled'].includes(task.status)) return 'history.stopped'
  if (['running', 'done', 'blocked'].includes(task.status)) return `phases.${task.status}`
  return task.status === 'archived' ? 'phases.done' : 'history.pending'
}

function Conversation({ work, roleName, assignee, onOpenSession }: {
  work: AgentBotWork; assignee: string; roleName: DetailsProps['roleName']; onOpenSession?: OpenSession
}) {
  const { t, i18n } = useTranslation()
  const sent = work.profile !== assignee
  const label = work.source === 'chat' ? t('agentBanner.history.chat')
    : sent ? t('agentBanner.history.to', { name: roleName(work.profile) })
    : work.sender ? t('agentBanner.history.from', { name: roleName(work.sender) }) : t('agentBanner.history.request')
  const senderLink = work.senderSessionId && work.sender
  const profile = senderLink || work.profile
  const id = senderLink ? work.senderSessionId : work.sessionId
  return <article className="agent-banner__record">
    <div className="agent-banner__meta">
      <strong className="text-workbench-ink">{label}</strong>
      <span className={cn(work.busy && 'text-workbench-accent', (work.outcome === 'error' || work.phase === 'blocked') && 'text-workbench-danger')}>
        {t(`agentBanner.${botState(work)}`)}
      </span>
      <time className="ml-auto">{formatTimestamp(work.updatedAt, i18n.resolvedLanguage)}</time>
    </div>
    {work.request && <div className="agent-banner__passage">
      <span>{t(work.source === 'chat' ? 'agentBanner.history.question' : 'agentBanner.history.request')}
        {work.requestTruncated && ` · ${t('agentBanner.history.excerpt')}`}</span>
      <p>{work.request}</p>
    </div>}
    {work.reply && <div className="agent-banner__passage">
      <span>{sent ? t('agentBanner.history.replyFrom', { name: roleName(work.profile) }) : t('agentBanner.history.reply')}
        {work.replyTruncated && ` · ${t('agentBanner.history.excerpt')}`}</span>
      <p>{work.reply}</p>
    </div>}
    {work.error && <div className="agent-banner__passage text-workbench-danger">
      <span>{t('agentBanner.history.problem')}</span><AgentErrorText error={work.error} />
    </div>}
    {(work.reply || (onOpenSession && id)) && <div className="agent-banner__actions">
      {onOpenSession && id && <button type="button" className="agent-banner__action text-workbench-ink" onClick={() => onOpenSession(profile, id)}>
        <IconArrowUpRight size={14} />{t(senderLink ? 'agentBanner.history.openSender' : 'agentBanner.history.open')}
      </button>}
      {work.reply && <CopyReply key={work.reply} reply={work.reply} excerpt={work.replyTruncated} />}
    </div>}
  </article>
}

export function AgentWorkDetails({ item, history, roleName, usageHint, actionError, onOpenSession, onOpenBot, onHide, onRestore, onClose }: DetailsProps) {
  const { t, i18n } = useTranslation()
  const [showAll, setShowAll] = React.useState(false)
  const { rows, events, canHide } = history
  const visibleCount = Math.max(2, rows.filter(row => row.priority < 2).length)
  const other = item.projectScope === 'other'
  const usage = item.usage
  const openSession: OpenSession | undefined = onOpenSession && ((profile, id) => { onOpenSession(profile, id); onClose() })
  return <div className="agent-banner__panel rounded-lg border border-workbench-border bg-workbench-surface-solid text-caption text-workbench-ink">
    <header className="flex flex-wrap items-center gap-2 bg-workbench-surface-solid">
      <strong className="mr-auto">{item.displayName} · {t('agentBanner.details')}</strong>
      {onOpenBot && item.workSource === 'bot' && !other &&
        <button className="agent-banner__action" type="button" onClick={() => { onOpenBot(item.assignee); onClose() }}>
          <IconArrowUpRight size={14} />{uiText('openRoleConversation')}
        </button>}
      {canHide && <button type="button" className="agent-banner__action text-workbench-muted" title={t('agentBanner.hideHint')} onClick={onHide}>
        <IconEyeOff size={13} />{t('agentBanner.clearHistory')}
      </button>}
      <button type="button" className="agent-banner__action" aria-label={t('common.close')} onClick={onClose}><IconX size={14} /></button>
    </header>
    {actionError && <div role="alert" className="rounded-md bg-workbench-danger-soft px-2 py-1.5 text-workbench-danger">{actionError}</div>}
    {other && <div>{t('agentBanner.otherProjectHint', { project: item.activeProjectName || item.activeProjectId })}</div>}
    {(showAll ? rows : rows.slice(0, visibleCount)).map(row => {
      if ('work' in row) return <Conversation key={row.key} work={row.work} assignee={item.assignee} roleName={roleName} onOpenSession={openSession} />
      const { task } = row
      const reason = task.deliveryDiagnostic?.summary || task.waitingReason
      return <article key={row.key} className="agent-banner__record">
        <div className="agent-banner__meta">
          <strong title={task.id} className="text-workbench-ink">{t('agentBanner.history.board')}</strong>
          <span className={task.status === 'blocked' ? 'text-workbench-danger' : undefined}>{t(`agentBanner.${boardState(task)}`)}</span>
          {task.usage?.totalTokens ? <span>{formatTokens(task.usage.totalTokens)} Token</span> : null}
          <time className="ml-auto">{formatTimestamp(row.at, i18n.resolvedLanguage)}</time>
        </div>
        <p className="select-text font-medium">{task.title}</p>
        {reason && <div className={cn('select-text whitespace-pre-wrap text-workbench-muted', task.deliveryDiagnostic?.stopped && 'text-workbench-danger')}>{reason}</div>}
      </article>
    })}
    {rows.length > visibleCount && <button type="button" className="agent-banner__action justify-self-start" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
      <IconChevronDown size={13} className={showAll ? 'rotate-180' : ''} />
      {showAll ? t('agentBanner.history.less') : t('agentBanner.history.more', { count: rows.length - visibleCount })}
    </button>}
    {events.length > 0 && <div className="grid gap-1.5">
      {events.length > 1 && <strong className="text-micro text-workbench-muted">{t('agentBanner.timeline')}</strong>}
      {events.map(event => <div key={event.id} className="flex gap-3 text-micro leading-5">
        <time className="shrink-0 tabular-nums text-workbench-muted">{formatTimestamp(event.at, i18n.resolvedLanguage)}</time>
        <div className={cn('min-w-0 select-text whitespace-pre-wrap', event.kind === 'error' && 'text-workbench-danger')}>
          {event.kind === 'error' ? <AgentErrorText error={event.summary} /> : event.summary}
        </div>
      </div>)}
    </div>}
    {onRestore && <button type="button" className="agent-banner__action justify-self-start text-workbench-muted" onClick={onRestore}>
      {t('agentBanner.showHistory')}
    </button>}
    {usage && usage.available !== false && usage.totalTokens > 0 && <footer className="agent-banner__meta" title={usageHint}>
      <span>{t('agentBanner.tokens.input')} {usage.inputTokens.toLocaleString()}</span>
      <span>{t('agentBanner.tokens.output')} {usage.outputTokens.toLocaleString()}</span>
      <span className="ml-auto">{t('agentBanner.tokens.total')} {usage.totalTokens.toLocaleString()} Token</span>
    </footer>}
  </div>
}
