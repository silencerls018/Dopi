import { isCanvasSetupClient } from '../../../electron/shared/canvasClientSetup'
import { CanvasClientSetupActions } from './CanvasClientSetupActions'
import type { CanvasClientSetup } from './useCanvasClientSetup'
import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconExternalLink, IconRefresh } from '@tabler/icons-react'
import { NATIVE_CANVAS_AGENT_NAMES, type NativeCanvasAgent } from '../../../electron/shared/nativeCanvas'
import { AuthorSupport } from '../../ui/support/AuthorSupport'
import { accountButton } from './accountStyles'
import { canvasAgentConnectionState, canvasAgentDownloadUrl, canvasAgentSetup } from './canvasAgentSetup'
import type { CanvasAgentConnection } from './useCanvasAgentConnections'
import { NativeMediaSettings } from './NativeMediaSettings'
import { NativeAccountNetworkSwitch } from './NativeAccountNetworkSwitch'

export function CanvasAgentConnectionPanel({ agent, connection, available, clientSetup, onVerify, onLogin }: {
  agent: NativeCanvasAgent; connection: CanvasAgentConnection; available: boolean; clientSetup: CanvasClientSetup
  onVerify: () => void; onLogin: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const setup = canvasAgentSetup[agent], name = NATIVE_CANVAS_AGENT_NAMES[agent]
  const { status, pending, error, loginOpened } = connection
  const state = canvasAgentConnectionState(status, error)
  const [mediaOpen, setMediaOpen] = React.useState(false)
  const [networkOpen, setNetworkOpen] = React.useState(false)
  return <section data-canvas-agent-panel={agent} aria-label={t('settings.connections.canvasAgents.connectionFor', { name })}>
    <div className="canvas-agent-connection-heading">
      <h3 className="text-body-sm font-semibold text-oxlyc-ink">{name}</h3>
      <span className="canvas-agent-status" data-state={pending ? 'checking' : state} role="status">
        {t(`settings.connections.canvasAgents.states.${pending ? pending === 'login' ? 'openingLogin' : 'checking' : state}`)}
      </span>
    </div>
    <p className="mt-2 text-caption leading-relaxed text-oxlyc-ink-60">{t(`settings.connections.canvasAgents.instructions.${agent}`)}</p>
    {status?.message ? <p className="mt-2 text-caption leading-relaxed text-oxlyc-ink-60">{status.message}</p> : null}
    <div className="mt-4 flex flex-wrap items-center gap-2" data-canvas-agent-actions>
      {(!clientSetup.available || status?.authState === 'verified') && <button type="button" className={accountButton} disabled={!available || !!pending} onClick={onVerify}>
        <IconRefresh size={14} stroke={1.5} className={pending === 'verify' ? 'animate-spin motion-reduce:animate-none' : ''} aria-hidden="true" />
        {t(state === 'ready' ? 'settings.connections.canvasAgents.refresh' : 'settings.connections.canvasAgents.verify')}
      </button>}
      {clientSetup.available ? <CanvasClientSetupActions key={agent} client={agent} setup={clientSetup} onRefresh={onVerify}
        installed={status?.installed} signedIn={status?.authState === 'verified'} /> : setup.login && status?.installed ? <button type="button" className={accountButton} disabled={!available || !!pending} onClick={onLogin}>
        {t('settings.connections.canvasAgents.login')}
      </button> : null}
      {(isCanvasSetupClient(agent) ? !clientSetup.clients[agent]?.error : status?.installed || !clientSetup.available) && <a className={accountButton} href={canvasAgentDownloadUrl(agent)} target="_blank" rel="noreferrer">
        {t(agent === 'doubao' || agent === 'traedesktop' ? 'settings.connections.canvasAgents.download' : 'settings.connections.canvasAgents.installGuide')}
        <IconExternalLink size={14} stroke={1.5} aria-hidden="true" />
      </a>}
    </div>
    {loginOpened ? <p role="status" className="mt-2 text-caption text-oxlyc-ink-60">{t('settings.connections.canvasAgents.loginOpened')}</p> : null}
    {error ? <p role="alert" className="mt-2 text-caption text-workbench-danger">{error}</p> : null}
    {state === 'error' ? <AuthorSupport context="connection" className="mt-2" /> : null}
    <p className="mt-3 text-caption leading-relaxed text-oxlyc-ink-60">{t('settings.connections.canvasAgents.chatSelection')}</p>
    {agent === 'traedesktop' ? <p className="mt-2 text-caption text-oxlyc-ink-60">{t('settings.connections.canvasAgents.desktopVerify')}</p> : null}
    {status?.resolvedPath ? <details className="canvas-agent-details"><summary>{t('settings.connections.canvasAgents.installationDetails')}</summary>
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
