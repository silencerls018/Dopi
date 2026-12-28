import { supportsDoubaoDesktop } from '../../../electron/shared/canvasClientSetup'
import { getDesktopBridge } from '../../desktop/bridge'
import { CanvasClientSetupActions, CanvasVersionAction } from './CanvasClientSetupActions'
import { CanvasClientPathControls } from './CanvasClientPathControls'
import type { CanvasClientSetup } from './useCanvasClientSetup'
import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconExternalLink, IconRefresh } from '@tabler/icons-react'
import { NATIVE_CANVAS_AGENT_NAMES, type NativeCanvasAgent } from '../../../electron/shared/nativeCanvas'
import { AuthorSupport } from '../../ui/support/AuthorSupport'
import { accountButton } from './accountStyles'
import { canChooseClientPath, canInstallCanvasClient, canvasAgentConnectionState, canvasAgentDownloadUrl, canvasAgentSetup } from './canvasAgentSetup'
import type { CanvasAgentConnection } from './useCanvasAgentConnections'
import { NativeMediaSettings } from './NativeMediaSettings'
import { NativeAccountNetworkSwitch } from './NativeAccountNetworkSwitch'
import { CanvasAccountAction } from './CanvasAccountAction'

function CanvasAgentVersion({ agent, setup, pending }: { agent: NativeCanvasAgent; setup: CanvasClientSetup; pending: boolean }) {
  const { t } = useTranslation()
  const key = 'settings.connections.canvasAgents.'
  const managed = canInstallCanvasClient(agent)
  const state = managed ? setup.clients[agent] : undefined
  if (state?.progress) return null
  if (!managed) {
    return <p className="mt-3 text-caption text-oxlyc-ink-60">
      {state?.version && <span className="mr-2">{t(key + 'currentVersion', { version: state.version })}</span>}
      {t(key + 'manualUpdates.' + agent)}
    </p>
  }
  const failed = !!state?.error || setup.errors[agent]?.action === 'setup'
  const checking = !!state?.checking
  const available = !checking && state?.updateAvailable && !!state.latestVersion
  const latest = !checking && !failed && state?.version && state.latestVersion && state.updateAvailable === false
  return <div data-canvas-agent-version={agent} className="mt-3 flex flex-wrap items-center gap-2 text-caption">
    <span role="status" className="break-words text-oxlyc-ink-60">
      {state?.version ? t(key + 'currentVersion', { version: state.version }) : t(key + 'clientVersion')}
      {available ? ` · ${t(key + 'newVersion', { version: state?.latestVersion })}` : latest ? ` · ${t(key + 'upToDate')}` : null}
    </span>
    <button type="button" className={accountButton} disabled={pending || checking || state?.signingIn || state?.signingOut}
      onClick={() => void setup.refresh(agent)}>
      <IconRefresh size={14} stroke={1.5} className={checking ? 'animate-spin motion-reduce:animate-none' : ''} aria-hidden="true" />
      {t(key + (checking ? 'checkingUpdate' : failed ? 'retryCheck' : 'checkUpdate'))}
    </button>
    {available && <CanvasVersionAction client={agent} setup={setup} disabled={pending} />}
    {available && agent === 'codex' && <p className="w-full text-oxlyc-ink-60">{t(key + 'codexCliUpdate')}</p>}
  </div>
}

export function CanvasAgentConnectionPanel({ agent, connection, available, clientSetup, onVerify, onLogin }: {
  agent: NativeCanvasAgent; connection: CanvasAgentConnection; available: boolean; clientSetup: CanvasClientSetup
  onVerify: () => void; onLogin: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const setup = canvasAgentSetup[agent], name = NATIVE_CANVAS_AGENT_NAMES[agent]
  const { status, pending, error, loginOpened } = connection
  const state = canvasAgentConnectionState(status, error)
  const managed = canInstallCanvasClient(agent)
  const setupState = managed ? clientSetup.clients[agent] : undefined
  const pathChange = canChooseClientPath(agent)
  const fallbackPicker = !clientSetup.available && status?.installed === false && pathChange
  const zcodeProgress = agent === 'zcode' && setupState?.progress
  const showDownloadLink = !clientSetup.available || (managed ? agent !== 'zcode' && !setupState?.error : status?.installed)
  const connectingDoubao = agent === 'doubao' && (clientSetup.connectingDoubao || pending === 'login')
  // A completed verification carries a model count even when the text model
  // selector failed. The media bridge checks the desktop login independently.
  const doubaoChecked = (status?.authState === 'verified' || status?.modelCount !== undefined) && !error && !connectingDoubao && pending !== 'verify'
  const [mediaOpen, setMediaOpen] = React.useState(false)
  const [networkOpen, setNetworkOpen] = React.useState(false)
  if (agent === 'doubao' && !supportsDoubaoDesktop(getDesktopBridge()?.platform)) {
    return <section data-canvas-agent-panel={agent} aria-label={name}>
      <h3 className="text-body-sm font-semibold text-oxlyc-ink">{name}</h3>
      <p role="status" className="mt-2 text-caption text-oxlyc-ink-60">{t('settings.connections.canvasAgents.doubaoWindowsOnly')}</p>
    </section>
  }
  return <section data-canvas-agent-panel={agent} aria-label={t('settings.connections.canvasAgents.connectionFor', { name })}>
    <div className="canvas-agent-connection-heading">
      <h3 className="text-body-sm font-semibold text-oxlyc-ink">{name}</h3>
      <span className="canvas-agent-status" data-state={pending || connectingDoubao || zcodeProgress ? 'checking' : state} role="status">
        {zcodeProgress ? t(`settings.connections.canvasAgents.${zcodeProgress.phase}`)
          : connectingDoubao ? t('settings.connections.canvasAgents.connectingDoubao')
          : t(`settings.connections.canvasAgents.states.${pending ? pending === 'login' ? 'openingLogin' : 'checking' : state}`)}
      </span>
    </div>
    <CanvasAccountAction key={agent} agent={agent} setup={clientSetup} signedIn={status?.authState === 'verified'} checking={pending === 'verify'} />
    {state !== 'error' && state !== 'noModels' && status?.authState !== 'verified' && <p className="mt-2 text-caption leading-relaxed text-oxlyc-ink-60">{t(`settings.connections.canvasAgents.instructions.${agent}`)}</p>}
    {status?.message && !zcodeProgress && !(agent === 'zcode' && !status.installed && setupState?.error) ? <p className="mt-2 text-caption leading-relaxed text-oxlyc-ink-60">{status.message}</p> : null}
    <div className="mt-4 flex flex-wrap items-center gap-2" data-canvas-agent-actions>
      {fallbackPicker ? <CanvasClientPathControls client={agent} configured={status?.configuredPath} disabled={!!pending} />
        : (!clientSetup.available || status?.authState === 'verified') && <button type="button" className={accountButton} disabled={!available || !!pending || setupState?.signingOut} onClick={onVerify}>
        <IconRefresh size={14} stroke={1.5} className={pending === 'verify' ? 'animate-spin motion-reduce:animate-none' : ''} aria-hidden="true" />
        {t(state === 'ready' ? 'settings.connections.canvasAgents.refresh' : 'settings.connections.canvasAgents.verify')}
      </button>}
      {clientSetup.available ? <CanvasClientSetupActions key={agent} client={agent} setup={clientSetup} onRefresh={onVerify} checking={!!pending} showVersion={false}
        installed={status?.installed} configured={status?.configuredPath} signedIn={status?.authState === 'verified'} emptyCatalog={state === 'noModels'} /> : setup.login && status?.installed ? <button type="button" className={accountButton} disabled={!available || !!pending} onClick={onLogin}>
        {t(agent === 'doubao' ? 'settings.connections.canvasAgents.openDoubao'
          : agent === 'zcode' ? 'settings.connections.canvasAgents.openZCode' : 'settings.connections.canvasAgents.login')}
      </button> : null}
      {showDownloadLink && <a className={accountButton} href={canvasAgentDownloadUrl(agent)} target="_blank" rel="noreferrer">
        {t(agent === 'doubao' || agent === 'traedesktop' || agent === 'zcode' ? 'settings.connections.canvasAgents.download' : 'settings.connections.canvasAgents.installGuide')}
        <IconExternalLink size={14} stroke={1.5} aria-hidden="true" />
      </a>}
    </div>
    {state === 'installed' && !pending && <p className="mt-2 text-caption text-oxlyc-ink-60">{t('settings.connections.canvasAgents.account.verify')}</p>}
    {clientSetup.available && status?.installed && <CanvasAgentVersion agent={agent} setup={clientSetup} pending={!!pending} />}
    {loginOpened ? <p role="status" className="mt-2 text-caption text-oxlyc-ink-60">{t('settings.connections.canvasAgents.loginOpened')}</p> : null}
    {error ? <p role="alert" className="mt-2 text-caption text-workbench-danger">{error}</p> : null}
    {state === 'error' ? <AuthorSupport context="connection" className="mt-2" /> : null}
    <p className="mt-3 text-caption leading-relaxed text-oxlyc-ink-60">{t('settings.connections.canvasAgents.chatSelection')}</p>
    {agent === 'doubao' ? <NativeMediaSettings key={doubaoChecked ? 'live' : 'saved'} provider="doubao"
      loggedIn={status?.authState === 'verified'} savedOnly={!doubaoChecked} /> : null}
    {agent === 'traedesktop' ? <p className="mt-2 text-caption text-oxlyc-ink-60">{t('settings.connections.canvasAgents.desktopVerify')}</p> : null}
    {pathChange && (status?.installed || (!status && error)) ? <CanvasClientPathControls client={agent} details resolved={status?.resolvedPath} configured={status?.configuredPath}
      disabled={!!pending || connectingDoubao || !!setupState?.progress || setupState?.signingIn || setupState?.signingOut} />
      : status?.resolvedPath ? <details className="canvas-agent-details"><summary>{t('settings.connections.canvasAgents.installationDetails')}</summary>
      <p className="break-all text-caption text-oxlyc-ink-60">{status.resolvedPath}</p>
    </details> : null}
    {setup.network ? <details className="canvas-agent-details" onToggle={event => setNetworkOpen(event.currentTarget.open)}>
      <summary>{t('settings.connections.canvasAgents.network')}</summary>
      {networkOpen ? <NativeAccountNetworkSwitch provider={setup.network} name={name} /> : null}
    </details> : null}
    {setup.media ? <details className="canvas-agent-details" onToggle={event => setMediaOpen(event.currentTarget.open)}>
      <summary>{t('settings.nativeMedia.title')}</summary>
      {mediaOpen ? <NativeMediaSettings provider={setup.media} loggedIn={status?.authState === 'verified'} /> : null}
    </details> : null}
  </section>
}
