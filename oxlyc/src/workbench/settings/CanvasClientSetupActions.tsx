import React from 'react'
import { IconArrowUpRight, IconRefresh } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { getDesktopBridge } from '../../desktop/bridge'
import type { NativeCanvasAgent } from '../../../electron/shared/nativeCanvas'
import { supportsDoubaoDesktop, supportsCanvasClientUpdate, type CanvasSetupClient } from '../../../electron/shared/canvasClientSetup'
import { canChooseClientPath, canInstallCanvasClient, canvasAgentDownloadUrl, canvasAgentSetup } from './canvasAgentSetup'
import { accountButton } from './accountStyles'
import { CanvasClientPathControls } from './CanvasClientPathControls'
import type { CanvasClientSetup } from './useCanvasClientSetup'

export function CanvasVersionAction({ client, setup, disabled }: { client: CanvasSetupClient; setup: CanvasClientSetup; disabled?: boolean }) {
  const { t } = useTranslation()
  const state = setup.clients[client]
  if (!state?.updateAvailable || !state.latestVersion || state.checking || state.progress) return null
  if (client === 'zcode') return <a className={accountButton} href={canvasAgentDownloadUrl(client)} target="_blank" rel="noreferrer">
    {t('settings.connections.canvasAgents.officialUpdate')}
  </a>
  return supportsCanvasClientUpdate(client) ? <button type="button" className={accountButton} disabled={disabled || state.signingIn || state.signingOut}
    title={`${state.version} → ${state.latestVersion}`} onClick={() => void setup.run(client, 'update')}>{t('settings.connections.canvasAgents.update')}</button> : null
}

export function CanvasClientSetupActions({ client, setup, installed, configured, signedIn, checking, emptyCatalog, onRefresh, showVersion = true, inComposer = false }: {
  client: NativeCanvasAgent; setup: CanvasClientSetup; installed?: boolean; signedIn?: boolean; checking?: boolean; emptyCatalog?: boolean; onRefresh: () => void; showVersion?: boolean; inComposer?: boolean
  configured?: string
}) {
  const { t } = useTranslation()
  const [region, setRegion] = React.useState<'cn' | 'global'>('cn')
  const managed = canInstallCanvasClient(client)
  const state = managed ? setup.clients[client] : undefined
  const present = installed ?? state?.installed
  const pickPath = present === false && canChooseClientPath(client)
  const desktopDoubao = client === 'doubao'
  const connecting = desktopDoubao && setup.connectingDoubao
  const opening = connecting || state?.signingIn
  const verifying = checking && !opening && !signedIn && managed && client !== 'zcode'
  const [handoff, setHandoff] = React.useState(false)
  const bridge = client === 'zcode' && emptyCatalog ? getDesktopBridge() : null
  const openWorkspace = bridge?.platform === 'win32' ? bridge.nativeCanvas?.openZCodeWorkspace : undefined
  const [workspace, setWorkspace] = React.useState<{ busy?: boolean; opened?: boolean; error?: string }>({})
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
  const retryInstall = client === 'zcode' && (state?.error || actionError?.action === 'setup')
  const loginError = state?.loginError || (!signedIn && actionError?.action === 'login' ? actionError.message : undefined)
  const error = loginError || state?.error || (actionError?.action === 'setup' ? actionError.message : undefined) || setup.errors.refresh?.message
  const key = 'settings.connections.canvasAgents.'
  async function openInZCode() {
    if (!openWorkspace || workspace.busy) return
    setWorkspace({ busy: true })
    try {
      const result = await openWorkspace()
      if (result.ok) {
        setWorkspace({ opened: true })
        setHandoff(true)
      } else setWorkspace({ error: result.error || t(key + 'zcodeWorkspaceFailed') })
    } catch { setWorkspace({ error: t(key + 'zcodeWorkspaceFailed') }) }
  }
  const ratio = progress?.total && progress.bytes !== undefined ? Math.min(1, progress.bytes / progress.total) : undefined
  if (!setup.available || (desktopDoubao && !supportsDoubaoDesktop(getDesktopBridge()?.platform))) return null
  // The previous "not installed" result may still be visible while ZCode lists its models.
  if (client === 'zcode' && checking && state?.installed && !present && !progress) {
    return <div data-client-setup={client} role="status" className="text-caption">{t(key + 'states.checking')}</div>
  }
  return <div className="flex flex-wrap items-center gap-2" data-client-setup={client}>
    {progress ? <div role="status" className="flex flex-wrap items-center gap-2 text-caption">
      <span>{t(key + progress.phase)}</span>
      <progress aria-label={t(key + progress.phase)} value={ratio} max={1} className="h-2 w-24" />
      {ratio !== undefined ? <span>{Math.round(ratio * 100)}%</span> : progress.bytes ? <span>{(progress.bytes / 1048576).toFixed(1)} MiB</span> : null}
    </div> : <>
      {pickPath && <CanvasClientPathControls client={client} configured={configured} disabled={checking || opening || state?.signingOut} />}
      {present === false && (managed
        ? <button type="button" className={accountButton} onClick={() => void setup.run(client, 'install')}>{t(key + (retryInstall ? 'retryInstall' : 'install'))}</button>
        : <a className={accountButton} href={canvasAgentDownloadUrl(client)} target="_blank" rel="noreferrer" onClick={() => setHandoff(!pickPath)}>{t(key + 'download')}</a>)}
      {present && (!signedIn || loginError || opening) ? <>
        {client === 'minimax' ? <select className={accountButton} aria-label={t(key + 'region')} value={region} disabled={state?.signingIn || state?.signingOut}
          onChange={event => setRegion(event.target.value === 'global' ? 'global' : 'cn')}>
          <option value="cn">{t(key + 'cn')}</option><option value="global">{t(key + 'global')}</option>
        </select> : null}
        {openWorkspace ? <button type="button" className={accountButton} disabled={workspace.busy}
          title={t(key + 'zcodeWorkspaceHint')} onClick={() => void openInZCode()}>
          {t(key + (workspace.busy ? 'zcodeWorkspaceOpening' : 'zcodeWorkspace'))}
        </button> : <button type="button" className={accountButton} data-setup-action="login" disabled={opening || verifying || state?.signingOut}
          onClick={() => { if (!desktopDoubao && (!managed || client === 'zcode')) setHandoff(true); void setup.login(client, client === 'minimax' ? region : undefined) }}>
          {t(key + (desktopDoubao ? connecting ? 'connectingDoubao' : 'openDoubao'
            : client === 'zcode' ? 'openZCode' : opening ? 'signingIn' : verifying ? 'states.checking' : loginError ? 'retrySignIn' : 'signIn'))}
          {inComposer && !opening && !verifying && <IconArrowUpRight size={14} aria-hidden="true" />}
        </button>}
      </> : null}
      {showVersion && managed && present && <CanvasVersionAction client={client} setup={setup} />}
    </>}
    {!progress && !pickPath && !signedIn && (handoff || present || !managed) ? <button type="button" className={accountButton} data-setup-action="verify"
      disabled={connecting || state?.signingOut || checking} title={t(key + (present ? 'verify' : 'refresh'))}
      aria-label={t(key + (present ? 'verify' : 'refresh'))} aria-busy={inComposer && checking || undefined}
      onClick={() => { setHandoff(false); onRefresh() }}>
      {inComposer && <IconRefresh size={15} aria-hidden="true" />}
      {inComposer ? <span>{t(key + (present ? 'verify' : 'refresh'))}</span> : t(key + (present ? 'verify' : 'refresh'))}
    </button> : null}
    {error && !loginError && managed && client !== 'zcode' ? <a className={accountButton} href={canvasAgentSetup[client].docsUrl} target="_blank" rel="noreferrer" onClick={() => setHandoff(!pickPath)}>{t(key + 'installGuide')}</a> : null}
    {showVersion && present && state?.version && !progress && (!inComposer || state.updateAvailable)
      ? <span className="text-caption text-oxlyc-ink-60">{state.version}{state.updateAvailable && ` → ${state.latestVersion}`}</span> : null}
    {desktopDoubao && present && !signedIn && !connecting && !error ? <p className="w-full text-caption text-oxlyc-ink-60">{t(key + 'doubaoConnectHint')}</p> : null}
    {error && !progress ? <p role="alert" className="w-full break-words text-caption text-workbench-danger">{error}</p> : null}
    {openWorkspace && workspace.opened ? <p role="status" className="w-full text-caption leading-relaxed text-oxlyc-ink-60">{t(key + 'zcodeWorkspaceHint')}</p> : null}
    {openWorkspace && workspace.error ? <p role="alert" className="w-full break-words text-caption text-workbench-danger">{workspace.error}</p> : null}
  </div>
}
