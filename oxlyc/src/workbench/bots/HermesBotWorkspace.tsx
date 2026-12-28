import { HermesRuntimePreparation } from './HermesRuntimePreparation'
import { PortableRuntimeError } from '../settings/PortableRuntimeError'
import { uiText } from '../../../electron/i18n/uiText'
import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconRefresh } from '@tabler/icons-react'
import { getDesktopBridge } from '../../desktop/bridge'
import { useHermesRenderer } from './useHermesRenderer'
import { AgentWorkBanner } from '../kanban/AgentWorkBanner'
import { useProjectTaskHistoryState } from '../project/projectTaskHistoryState'
import type { CreationBotInput } from '../../../electron/bots/creationBotInput'
import { DRAMA_OPEN_EVENT, readDramaLibraryLink } from '../../../electron/shared/dramaAnalysisTool'

export function HermesBotWorkspace({ projectId = '', creation }: { projectId?: string; projectName?: string; creation?: {
  profile: string; readInput: () => CreationBotInput; onSubmitted?: () => void; onProfileChange?: (profile: string) => void
} }): React.JSX.Element {
  const renderer = useHermesRenderer()
  const { t } = useTranslation()
  const resetting = useProjectTaskHistoryState(state => state.resettingProjectId === projectId)
  const resetAt = useProjectTaskHistoryState(state => state.cutoffs[projectId] ?? 0)
  const frame = React.useRef<HTMLIFrameElement>(null)
  const creationRef = React.useRef(creation)
  const initialProfile = React.useRef(creation?.profile)
  creationRef.current = creation
  React.useEffect(() => { if (frame.current) frame.current.inert = resetting }, [resetting, resetAt, renderer.url])
  const [ready, setReady] = React.useState(false)
  const [error, setError] = React.useState('')
  const [refreshing, setRefreshing] = React.useState(false)
  React.useEffect(() => {
    if (ready && creation?.profile) frame.current?.contentWindow?.postMessage({ channel: 'oxlyc-hermes-capabilities', kind: 'open-bot-profile', profile: creation.profile }, '*')
  }, [ready, creation?.profile])
  const refreshRequest = React.useRef<{ id: string; timer: number } | null>(null)
  const refresh = () => {
    if (refreshRequest.current || !frame.current?.contentWindow) return
    const id = crypto.randomUUID()
    setRefreshing(true); setError('')
    const timer = window.setTimeout(() => {
      if (refreshRequest.current?.id !== id) return
      refreshRequest.current = null; setRefreshing(false)
      setError('BOT 页面暂未响应，当前输入仍保留，请稍后再试。')
    }, 45_000)
    refreshRequest.current = { id, timer }
    frame.current.contentWindow.postMessage({ channel: 'oxlyc-hermes-capabilities', kind: 'refresh-bot-page', id }, '*')
  }
  React.useEffect(() => {
    const api = getDesktopBridge()?.bots
    setReady(false); setError(''); setRefreshing(false)
    if (!renderer.url) return
    let disposed = false
    let serverResetAt = 0
    const timeout = window.setTimeout(() => setError('Agent BOT 页面启动超时，请重试或完整重启 Dopi'), 150_000)
    const receive = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow || event.data?.channel !== 'oxlyc-hermes-capabilities') return
      const message = event.data
      if (message.kind === 'ready') { window.clearTimeout(timeout); setReady(true); setError(''); return }
      if (message.kind === 'active-bot-profile' && typeof message.profile === 'string') {
        creationRef.current?.onProfileChange?.(message.profile)
        return
      }
      if (message.kind === 'bot-page-refreshed') {
        const pending = refreshRequest.current
        if (!pending || message.id !== pending.id) return
        window.clearTimeout(pending.timer)
        refreshRequest.current = null; setRefreshing(false)
        setError(message.ok ? '' : String(message.error || '刷新失败，当前输入已保留，请重试。'))
        return
      }
      if (typeof message.id !== 'string') return
      const respond = (ok: boolean, value?: unknown) => {
        if (disposed) return
        frame.current?.contentWindow?.postMessage({ channel: message.channel, kind: 'response', id: message.id, ok, ...(ok ? { result: value } : { error: String(value) }) }, '*')
      }
      if (useProjectTaskHistoryState.getState().resettingProjectId === projectId) { respond(false, '当前项目正在清空记录，请稍候'); return }
      if (message.kind === 'open-external') {
        const url = String(message.payload?.url || '')
        const drama = readDramaLibraryLink(url, projectId)
        if (drama) {
          window.dispatchEvent(new CustomEvent(DRAMA_OPEN_EVENT, { detail: drama }))
          respond(true); return
        }
        if (url.startsWith('https://dopi.invalid/')) { respond(false, '此入口属于其他项目'); return }
        if (/^https?:\/\//i.test(url)) { window.open(url, '_blank', 'noopener,noreferrer'); respond(true); return }
        if (/^file:/i.test(url) && api?.desktop) {
          void api.desktop(projectId, { kind: 'file', action: 'open', path: url, resetAt: serverResetAt, surface: creationRef.current ? 'creation' : 'bots' })
            .then(value => respond(true, value)).catch(cause => respond(false, cause instanceof Error ? cause.message : String(cause)))
        } else respond(false, '不支持打开这个地址')
        return
      }
      if (message.kind === 'bots' && message.payload?.kind === 'open-model-settings') {
        window.dispatchEvent(new CustomEvent('oxlyc-open-model-catalog'))
        respond(true)
        return
      }
      const request = message.kind === 'bots' ? message.payload : message.kind === 'api' ? { kind: 'api', request: message.payload } : null
      if (!request || !api?.desktop) { respond(false, '当前桌面版本不支持官方 BOT 页面'); return }
      const requestCreation = creationRef.current
      const withPage = requestCreation && request.kind === 'rpc' && ['prompt.submit', 'session.redirect'].includes(request.method)
      let creationInput: CreationBotInput | undefined
      try { if (withPage) creationInput = requestCreation.readInput() }
      catch (cause) { respond(false, cause instanceof Error ? cause.message : String(cause)); return }
      void api.desktop(projectId, { ...request, ...(creationInput ? { creationInput } : {}), resetAt: serverResetAt, surface: requestCreation ? 'creation' : 'bots' }).then(value => {
        if (request.kind === 'prepare' && value && typeof value === 'object' && 'resetAt' in value) serverResetAt = Number(value.resetAt) || 0
        const status = value && typeof value === 'object' && 'status' in value ? value.status : undefined
        const rpcFailed = value && typeof value === 'object' && '__oxlycRpcError' in value
        if (withPage && !rpcFailed && (request.method === 'prompt.submit' || status === 'redirected' || status === 'queued')) requestCreation.onSubmitted?.()
        respond(true, value)
      }).catch(cause => {
        const text = cause instanceof Error ? cause.message : String(cause)
        if (request.kind === 'prepare') setError(text)
        respond(false, text)
      })
    }
    window.addEventListener('message', receive)
    const modelCatalogChanged = () => frame.current?.contentWindow?.postMessage({ channel: 'oxlyc-hermes-capabilities', kind: 'model-catalog-changed' }, '*')
    window.addEventListener('oxlyc-model-catalog-changed', modelCatalogChanged)
    const unsubscribe = api?.onDesktopEvent?.(payload => {
      if (payload && typeof payload === 'object' && 'projectId' in payload && payload.projectId !== projectId) return
      frame.current?.contentWindow?.postMessage({ channel: 'oxlyc-hermes-capabilities', kind: 'gateway-event', payload }, '*')
    })
    return () => {
      disposed = true; window.clearTimeout(timeout)
      if (refreshRequest.current) window.clearTimeout(refreshRequest.current.timer)
      refreshRequest.current = null
      window.removeEventListener('message', receive); window.removeEventListener('oxlyc-model-catalog-changed', modelCatalogChanged); unsubscribe?.()
    }
  }, [projectId, resetAt, renderer.url])
  return <div className="flex h-full min-h-0 flex-col bg-workbench-bg text-workbench-ink">
    {!creation && <AgentWorkBanner onOpenBot={profile => frame.current?.contentWindow?.postMessage({ channel: 'oxlyc-hermes-capabilities', kind: 'open-bot-profile', profile }, '*')}
      actions={<><button type="button" className="h-8 whitespace-nowrap px-2 text-caption hover:bg-workbench-surface-soft" onClick={() => window.dispatchEvent(new CustomEvent(DRAMA_OPEN_EVENT, { detail: { projectId } }))}>打开全剧资产库</button>
        <button type="button" title={uiText('refreshListsAndSessionsWhilePreservingDraftsAttachments')} aria-label={uiText('refreshBotPage')} aria-busy={refreshing} disabled={refreshing || resetting} onClick={refresh} className="flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded px-2 text-caption hover:bg-workbench-surface-soft disabled:opacity-50"><IconRefresh size={16} className={refreshing ? 'animate-spin' : undefined} /><span>{refreshing ? uiText('refreshing') : uiText('refreshBotPage')}</span></button></>} />}
    {resetting ? <div role="status" className="border-b border-workbench-border px-3 py-2 text-caption text-workbench-muted">{t('projectTaskReset.chatPaused')}</div> : null}
    {error || renderer.error ? <div role="alert" className="border-b border-workbench-border px-3 py-2 text-caption text-workbench-danger">{renderer.error || error}{renderer.error ? <button type="button" className="ml-3 underline" disabled={renderer.busy} onClick={renderer.retry}>{t('portableRuntime.retry')}</button> : null}{renderer.url && renderer.error ? <PortableRuntimeError details={renderer.details} /> : null}</div> : null}
    <div className="relative min-h-0 flex-1">
      {!renderer.url ? <HermesRuntimePreparation runtime={renderer} /> : null}
      {renderer.url && <iframe key={`${projectId}:${resetAt}`} ref={frame} title={creation ? uiText('creationBotChat') : uiText('officialHermesBotsAndGroupChats')} src={`${renderer.url}?embed=bots${creation ? `&surface=creation&profile=${encodeURIComponent(initialProfile.current || 'film-director')}` : ''}`} className="h-full w-full border-0" />}
      {renderer.url && !ready && !error && !renderer.error ? <div className="pointer-events-none absolute inset-0 grid place-items-center bg-workbench-bg text-caption text-workbench-muted">{renderer.preparing || uiText('connectingToHermesBots')}</div> : null}

    </div>
  </div>
}
