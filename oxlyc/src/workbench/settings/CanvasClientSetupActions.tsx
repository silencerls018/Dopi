import React from 'react'
import { useTranslation } from 'react-i18next'
import { isCanvasSetupClient } from '../../../electron/shared/canvasClientSetup'
import type { NativeCanvasAgent } from '../../../electron/shared/nativeCanvas'
import { canvasAgentDownloadUrl, canvasAgentSetup } from './canvasAgentSetup'
import { accountButton } from './accountStyles'
import type { CanvasClientSetup } from './useCanvasClientSetup'

export function CanvasClientSetupActions({ client, setup, installed, signedIn, onRefresh }: {
  client: NativeCanvasAgent; setup: CanvasClientSetup; installed?: boolean; signedIn?: boolean; onRefresh: () => void
}) {
  const { t } = useTranslation()
  const [region, setRegion] = React.useState<'cn' | 'global'>('cn')
  const managed = isCanvasSetupClient(client)
  const state = managed ? setup.clients[client] : undefined
  const present = installed ?? state?.installed
  const [handoff, setHandoff] = React.useState(false)
  const refresh = React.useRef(onRefresh)
  refresh.current = onRefresh
  React.useEffect(() => {
    if (!handoff) return
    const returned = () => { setHandoff(false); refresh.current() }
    window.addEventListener('focus', returned)
    return () => window.removeEventListener('focus', returned)
  }, [handoff])
  const progress = state?.progress
  const actionError = setup.errors[client]
  const loginError = state?.loginError || (actionError?.action === 'login' ? actionError.message : undefined)
  const error = loginError || state?.error || actionError?.message || setup.errors.refresh?.message
  const key = 'settings.connections.canvasAgents.'
  const ratio = progress?.total && progress.bytes !== undefined ? progress.bytes / progress.total : undefined
  if (!setup.available) return null
  return <div className="flex flex-wrap items-center gap-2" data-client-setup={client}>
    {progress ? <div role="status" className="flex flex-wrap items-center gap-2 text-caption">
      <span>{t(key + progress.phase)}</span>
      <progress aria-label={t(key + progress.phase)} value={ratio} max={1} className="h-2 w-24" />
      {ratio !== undefined ? <span>{Math.round(ratio * 100)}%</span> : progress.bytes ? <span>{(progress.bytes / 1048576).toFixed(1)} MiB</span> : null}
    </div> : <>
      {present === false && (managed
        ? <button type="button" className={accountButton} onClick={() => void setup.run(client, 'install')}>{t(key + 'install')}</button>
        : <a className={accountButton} href={canvasAgentDownloadUrl(client)} target="_blank" rel="noreferrer" onClick={() => setHandoff(true)}>{t(key + 'download')}</a>)}
      {present && (!signedIn || loginError || state?.signingIn) ? <>
        {client === 'minimax' ? <select className={accountButton} aria-label={t(key + 'region')} value={region} disabled={state?.signingIn}
          onChange={event => setRegion(event.target.value === 'global' ? 'global' : 'cn')}>
          <option value="cn">{t(key + 'cn')}</option><option value="global">{t(key + 'global')}</option>
        </select> : null}
        <button type="button" className={accountButton} disabled={state?.signingIn}
          onClick={() => { setHandoff(true); void setup.login(client, client === 'minimax' ? region : undefined) }}>
          {t(key + (state?.signingIn ? 'signingIn' : loginError ? 'retrySignIn' : client === 'doubao' ? 'openDoubao' : 'signIn'))}
        </button>
      </> : null}
      {managed && present && state?.updateAvailable && !state.checking ? <button type="button" className={accountButton} disabled={state.signingIn}
        title={`${state.version} → ${state.latestVersion}`} onClick={() => void setup.run(client, 'update')}>{t(key + 'update')}</button> : null}
    </>}
    {!progress && !signedIn && (handoff || present || !managed) ? <button type="button" className={accountButton}
      onClick={() => { setHandoff(false); onRefresh() }}>{t(key + (present ? 'verify' : 'refresh'))}</button> : null}
    {error && !loginError && managed ? <a className={accountButton} href={canvasAgentSetup[client].docsUrl} target="_blank" rel="noreferrer" onClick={() => setHandoff(true)}>{t(key + 'installGuide')}</a> : null}
    {state?.version && !progress ? <span className="text-caption text-oxlyc-ink-60">{state.version}{state.updateAvailable && ` → ${state.latestVersion}`}</span> : null}
    {error ? <p role="alert" className="w-full text-caption text-workbench-danger">{error}</p> : null}
  </div>
}
