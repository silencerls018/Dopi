import React from 'react'
import { useTranslation } from 'react-i18next'
import { getDesktopBridge } from '../../desktop/bridge'
import { WorkbenchButton } from '../../design'
import { useProjectTaskHistoryState } from '../project/projectTaskHistoryState'
import { HermesRuntimePreparation } from './HermesRuntimePreparation'
import { officialBotViewBounds } from './officialBotViewBounds'
import { useHermesRenderer } from './useHermesRenderer'

export type OfficialBotProps = { projectId: string; active: boolean; projectReady: boolean; onActive?: (viewId: string) => void }

function GatewayProgress({ active }: { active: boolean }) {
  const { t } = useTranslation()
  const [started] = React.useState(() => performance.now())
  const [seconds, setSeconds] = React.useState(0)
  React.useEffect(() => {
    if (!active) return
    let timer: number
    const refresh = () => {
      window.clearTimeout(timer)
      if (document.hidden) return
      const elapsed = performance.now() - started
      setSeconds(Math.floor(elapsed / 1000))
      timer = window.setTimeout(refresh, elapsed < 15_000 ? 15_000 - elapsed : 5_000)
    }
    refresh()
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [active, started])
  return <p role="status" className="text-caption text-workbench-muted">
    {seconds < 15 ? t('botMode.connectingGateway') : <>
      {t('botMode.gatewayStarting')}
      <span aria-hidden="true" className="ml-2 tabular-nums">{t('botMode.gatewayWait', { seconds })}</span>
    </>}
  </p>
}

function OfficialWebapp({ projectId, active, onActive }: Omit<OfficialBotProps, 'projectReady'>) {
  const { t } = useTranslation()
  const api = getDesktopBridge()?.agentRuntime
  const host = React.useRef<HTMLDivElement>(null)
  const [attempt, retry] = React.useReducer(value => value + 1, 0)
  const [error, setError] = React.useState('')
  const [ready, setReady] = React.useState(false)
  const [stalled, setStalled] = React.useState(false)
  const [stage, setStage] = React.useState<'project' | 'gateway' | 'page'>('project')
  const activeRef = React.useRef(active)
  const onActiveRef = React.useRef(onActive)
  React.useLayoutEffect(() => { onActiveRef.current = onActive }, [onActive])
  const failedInBackground = React.useRef(false)
  const syncLayout = React.useRef<(() => void) | null>(null)
  React.useLayoutEffect(() => {
    activeRef.current = active
    if (active && failedInBackground.current) {
      failedInBackground.current = false
      retry()
    }
    syncLayout.current?.()
    // Parent callback refs remove the slot's inert flag after child layout effects.
    // Publish the usable bounds after the entire commit, even in an occluded window
    // where Chromium may suspend requestAnimationFrame.
    if (active) queueMicrotask(() => { if (activeRef.current) syncLayout.current?.() })
  }, [active])

  React.useLayoutEffect(() => {
    const element = host.current
    if (!api?.openBotWebapp || !element) return
    const id = crypto.randomUUID()
    let disposed = false
    let failed = false
    let authenticated = false
    let frame = 0
    const timers: number[] = []
    const measure = () => activeRef.current && !failed ? officialBotViewBounds(element) : null
    const initial = measure()
    let previous = JSON.stringify(initial)
    const publish = (force = false) => {
      if (disposed) return
      const bounds = measure()
      const key = JSON.stringify(bounds)
      if (force || previous !== key) {
        previous = key
        api.setBotWebappBounds?.(id, bounds)
        // A prewarmed slot may still be inert on the first layout pass. Navigate
        // only once the authenticated guest has actually been given visible bounds.
        if (authenticated && bounds) onActiveRef.current?.(id)
      }
    }
    const refresh = () => publish(true)
    const schedule = () => {
      if (!activeRef.current || frame) return
      frame = requestAnimationFrame(() => { frame = 0; publish() })
    }
    syncLayout.current = refresh
    setError('')
    setReady(false)
    setStalled(false)
    setStage('project')
    const onFailure = (reason: string) => {
      if (disposed) return
      failed = true
      failedInBackground.current = !activeRef.current
      refresh()
      setError(reason.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''))
    }
    const unsubscribe = api.onBotWebappFailure?.(event => { if (event.viewId === id) onFailure(event.message) })
    const stopProgress = api.onBotWebappProgress?.(event => {
      if (event.viewId !== id || disposed || failed) return
      if (event.stage === 'stalled' || event.stage === 'responsive') setStalled(event.stage === 'stalled')
      else setStage(event.stage)
    })
    // The main process keeps the guest hidden until authentication completes. Supply
    // its real destination now, including layout changes while Hermes starts.
    void api.openBotWebapp(projectId, id, initial).then(() => {
      if (disposed || failed) return
      authenticated = true
      setReady(true)
      refresh()
      // Chromium may settle layout or restore an occluded window after the navigation
      // callback. Re-measure from the live DOM even when no resize event was emitted.
      for (const ms of [100, 500, 1500]) timers.push(window.setTimeout(refresh, ms))
    }).catch(reason => onFailure(reason instanceof Error ? reason.message : String(reason)))

    const resize = new ResizeObserver(schedule)
    resize.observe(element)
    const intersection = new IntersectionObserver(schedule)
    intersection.observe(element)
    const mutations = new MutationObserver(schedule)
    mutations.observe(document.body, { subtree: true, childList: true, attributes: true,
      attributeFilter: ['class', 'style', 'hidden', 'inert', 'open', 'role', 'aria-hidden', 'aria-modal', 'data-state'] })
    window.addEventListener('resize', schedule)
    window.addEventListener('scroll', schedule, true)
    window.addEventListener('focus', refresh)
    document.addEventListener('transitionend', schedule, true)
    document.addEventListener('animationend', schedule, true)
    document.addEventListener('toggle', schedule, true)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      disposed = true
      syncLayout.current = null
      cancelAnimationFrame(frame)
      timers.forEach(window.clearTimeout)
      resize.disconnect()
      intersection.disconnect()
      mutations.disconnect()
      window.removeEventListener('resize', schedule)
      window.removeEventListener('scroll', schedule, true)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('transitionend', schedule, true)
      document.removeEventListener('animationend', schedule, true)
      document.removeEventListener('toggle', schedule, true)
      document.removeEventListener('visibilitychange', refresh)
      unsubscribe?.()
      stopProgress?.()
      api.closeBotWebapp?.(id)
    }
  }, [api, attempt, projectId])

  const issue = api?.openBotWebapp ? error : t('botMode.officialDesktopRequired')
  return <div ref={host} data-hermes-bot-webapp={projectId} aria-label={t('botMode.officialPage')}
    className="grid h-full w-full min-h-0 min-w-0 place-items-center bg-workbench-bg">
    {issue ? <div role="alert" className="max-w-xl space-y-3 p-5 text-caption text-workbench-ink">
      <p>{issue}</p>
      {api?.openBotWebapp && <WorkbenchButton onClick={retry}>{t('portableRuntime.retry')}</WorkbenchButton>}
    </div> : stalled ? <div role="status" className="max-w-xl space-y-3 p-5 text-caption text-workbench-ink">
      <p>{t('botMode.pageStalled')}</p>
      <WorkbenchButton onClick={retry}>{t('botMode.reconnectPage')}</WorkbenchButton>
    </div> : ready ? null : stage === 'gateway' ? <GatewayProgress key={`${projectId}:${attempt}`} active={active} /> :
      <p role="status" className="text-caption text-workbench-muted">
        {t(stage === 'project' ? 'botMode.preparingProject' : 'botMode.openingOfficialPage')}
      </p>}
  </div>
}

export default function OfficialHermesBotWorkspace({ projectId, active, projectReady, onActive }: OfficialBotProps) {
  const { t } = useTranslation()
  const runtime = useHermesRenderer()
  const resetting = useProjectTaskHistoryState(state => state.resettingProjectId === projectId)
  const mayOpen = projectReady && !resetting
  const [opened, setOpened] = React.useState(false)
  React.useEffect(() => { if (mayOpen) setOpened(true) }, [mayOpen])
  if (!runtime.url) return <HermesRuntimePreparation runtime={runtime} />
  return <div className="relative h-full w-full">
    {(mayOpen || opened) && <OfficialWebapp projectId={projectId} active={active && mayOpen} onActive={onActive} />}
    {resetting && <p role="status" className="absolute inset-0 grid place-items-center bg-workbench-bg text-caption">{t('projectTaskReset.chatPaused')}</p>}
  </div>
}
