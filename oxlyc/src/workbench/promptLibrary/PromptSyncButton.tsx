import { uiText } from '../../../electron/i18n/uiText'
import React from 'react'
import { IconRefresh } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { getPromptSyncTarget, savePromptSyncTarget, onPromptSyncProgress } from '../api/promptLibraryApi'
import type { PromptSyncProgress } from '../../../electron/shared/promptSyncProgress'
import { PromptSyncAccess } from './PromptSyncAccess'

type SyncCounts = { added: number; updated: number; preserved: number; pushed: number; conflicts: number; branch: string }
type Props = { onSync: (remote: string) => Promise<SyncCounts>; disabled?: boolean }

export function PromptSyncButton({ onSync, disabled }: Props): React.JSX.Element {
  const { t } = useTranslation()
  const [busy, setBusy] = React.useState(false)
  const [result, setResult] = React.useState<SyncCounts>()
  const [error, setError] = React.useState('')
  const [remote, setRemote] = React.useState('')
  const [savedRemote, setSavedRemote] = React.useState('')
  const [setupBusy, setSetupBusy] = React.useState(false)
  const [gitInstalled, setGitInstalled] = React.useState<boolean>()
  const editVersion = React.useRef(0)
  const [branch, setBranch] = React.useState('')
  const loaded = !!savedRemote
  const [reviewTarget, setReviewTarget] = React.useState(false)
  const [progress, setProgress] = React.useState<PromptSyncProgress>()
  const pending = React.useRef(false)
  React.useEffect(() => onPromptSyncProgress(value => { if (pending.current) setProgress(value) }), [])
  const observeTarget = React.useCallback((target: { remote: string; branch: string }) => {
    if (savedRemote && target.remote !== savedRemote) {
      setReviewTarget(true)
      setResult(undefined)
    }
    setRemote(draft => draft === savedRemote ? target.remote : draft)
    setSavedRemote(target.remote)
    setBranch(target.branch)
  }, [savedRemote])
  React.useEffect(() => {
    let active = true
    const refresh = () => {
      void getPromptSyncTarget().then(target => { if (active) observeTarget(target) })
        .catch(cause => { if (active) setError(cause instanceof Error ? cause.message : String(cause)) })
    }
    if (!loaded) refresh()
    window.addEventListener('focus', refresh)
    return () => { active = false; window.removeEventListener('focus', refresh) }
  }, [loaded, observeTarget])
  const reportFailure = async (cause: unknown) => {
    setError(cause instanceof Error ? cause.message : t('libraries.prompt.sync.failed'))
    try { observeTarget(await getPromptSyncTarget()) } catch { /* Keep the action's error visible. */ }
  }
  const saveRemote = async () => {
    if (remote === savedRemote) return remote
    const version = editVersion.current
    const target = await savePromptSyncTarget(remote, savedRemote)
    setSavedRemote(target.remote)
    if (editVersion.current === version) { setRemote(target.remote); setError('') }
    return target.remote
  }
  const sync = async () => {
    if (pending.current || disabled || setupBusy || gitInstalled === false || !loaded) return
    pending.current = true
    setBusy(true)
    setError('')
    setResult(undefined)
    setProgress({ phase: 'fetching' })
    try { setResult(await onSync(await saveRemote())); setReviewTarget(false) }
    catch (cause) { await reportFailure(cause) }
    finally { pending.current = false; setBusy(false); setProgress(undefined) }
  }
  return <div className="flex min-w-0 flex-col gap-1" data-testid="prompt-sync-controls">
    <label className="text-micro text-oxlyc-ink-60" htmlFor="prompt-sync-remote">{t('libraries.prompt.sync.remote')}</label>
    <input id="prompt-sync-remote" type="url" value={remote} disabled={busy || setupBusy || !loaded} onChange={event => {
      editVersion.current++; setRemote(event.target.value); setError(''); setResult(undefined); setReviewTarget(false)
    }}
      onBlur={() => { if (loaded && !pending.current && !reviewTarget) void saveRemote().catch(reportFailure) }} placeholder={uiText('httpsExampleComProjectGit')}
      className="h-8 min-w-0 rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-2 text-micro text-oxlyc-ink"
      aria-label={t('libraries.prompt.sync.remote')} />
    {branch ? <span className="text-micro text-oxlyc-ink-60">{t('libraries.prompt.sync.branch', { branch })}</span> : null}
    {reviewTarget && <span role="status" className="text-micro break-words text-oxlyc-ink-60">
      {t('libraries.prompt.sync.targetChanged', { remote: savedRemote })}
    </span>}
    {loaded && savedRemote === remote && <PromptSyncAccess key={savedRemote} remote={savedRemote} disabled={busy || !!disabled}
      onGit={setGitInstalled} onBusy={setSetupBusy} onUpdated={() => { setError(''); setResult(undefined) }} />}
    <button type="button" disabled={disabled || busy || setupBusy || gitInstalled === false || !loaded} onClick={() => { void sync() }} title={t('libraries.prompt.sync.hint')}
      className="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-3 text-caption text-oxlyc-ink hover:bg-oxlyc-ink-05 disabled:opacity-40">
      <IconRefresh size={14} className={busy ? 'animate-spin' : undefined} />
      {t(busy ? 'libraries.prompt.sync.syncing' : 'libraries.prompt.sync.button')}
    </button>
    {busy && progress ? <span role="status" className="text-micro text-oxlyc-ink-60">
      {t(`libraries.prompt.sync.phases.${progress.phase}`)}
      {progress.total ? ` (${progress.completed ?? 0}/${progress.total})` : ''}
    </span> : null}
    {result ? <span role="status" className="max-w-64 text-micro text-oxlyc-ink-60">{t('libraries.prompt.sync.done', result)}</span> : null}
    {error ? <span role="alert" className="max-w-64 break-words text-micro text-workbench-danger">{error}</span> : null}
  </div>
}
