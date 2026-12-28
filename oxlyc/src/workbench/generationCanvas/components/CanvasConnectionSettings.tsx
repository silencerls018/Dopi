import { chatText } from '../../../../electron/shared/canvasChatCopy'
import React from 'react'
import { IconSettings, IconRefresh, IconX } from '@tabler/icons-react'
import { WorkbenchIconButton } from '../../../design'
import { AuthorSupport } from '../../../ui/support/AuthorSupport'
import { NativeAccountNetworkSwitch } from '../../settings/NativeAccountNetworkSwitch'
import { CanvasAccountAction } from '../../settings/CanvasAccountAction'
import { canChooseClientPath } from '../../settings/canvasAgentSetup'
import { CanvasClientPathControls } from '../../settings/CanvasClientPathControls'
import type { CanvasClientSetup } from '../../settings/useCanvasClientSetup'
import { isCanvasLogoutClient } from '../../../../electron/shared/canvasClientSetup'
import type { NativeNetworkProvider } from '../../../../electron/ai/nativeAccountNetworkTypes'
import type { NativeCanvasAgent } from '../agent/nativeCanvasClient'

const NETWORK: Partial<Record<NativeCanvasAgent, NativeNetworkProvider>> = {
  codex: 'codex', workbuddy: 'workbuddy', qoder: 'qoder', gemini: 'antigravity', doubaocli: 'doubaocli', trae: 'trae', minimax: 'minimax',
}

/** Connection actions live in the header, outside the message composer. */
export function CanvasConnectionSettings({ agent, name, status, capabilityNote, loading, refreshing, checkingClients, onRefresh, setup, installed, signedIn, busy }: {
  agent: NativeCanvasAgent; name: string; status: string; loading: boolean; refreshing: boolean; checkingClients: boolean; onRefresh: () => void
  capabilityNote?: string
  setup: CanvasClientSetup; installed?: boolean; signedIn: boolean; busy: boolean
}): React.JSX.Element {
  const [open, setOpen] = React.useState(false)
  const ref = React.useRef<HTMLDivElement>(null)
  const trigger = React.useRef<HTMLButtonElement>(null)
  React.useEffect(() => { setOpen(false) }, [agent])
  React.useEffect(() => {
    if (!open) return
    const dismiss = (event: PointerEvent) => { if (!ref.current?.contains(event.target as Node)) setOpen(false) }
    window.addEventListener('pointerdown', dismiss)
    return () => window.removeEventListener('pointerdown', dismiss)
  }, [open])
  const provider = NETWORK[agent]
  const signingOut = isCanvasLogoutClient(agent) && setup.clients[agent]?.signingOut
  return <div className="canvas-assistant__connection-settings" ref={ref}
    onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node)) setOpen(false) }} onKeyDown={event => {
    if (event.key === 'Escape') { setOpen(false); trigger.current?.focus() }
  }}>
    <button ref={trigger} type="button" aria-label={chatText('智能体连接设置', 'Agent connection settings')} title={chatText('连接设置', 'Connection settings')} aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen(!open)}><IconSettings size={16} /></button>
    {open ? <div className="canvas-assistant__connection-menu" role="dialog" aria-label={chatText('智能体连接设置', 'Agent connection settings')}>
      <div className="canvas-assistant__skill-heading"><strong>{name}{chatText(' · 连接设置', ' · Connection settings')}</strong><WorkbenchIconButton label={chatText('关闭连接设置', 'Close connection settings')} icon={<IconX size={14} />} onClick={() => setOpen(false)} /></div>
      <div className="canvas-assistant__connection-status"><span role="status">{loading ? chatText('正在检测…', 'Checking…') : checkingClients ? chatText('正在后台刷新…', 'Refreshing in background…') : refreshing ? chatText('正在更新模型列表…', 'Updating model list…') : status}</span>
        <WorkbenchIconButton label={chatText('刷新本机智能体', 'Refresh local agents')} disabled={loading || refreshing || checkingClients || signingOut} icon={<IconRefresh size={14} />} onClick={onRefresh} /></div>
      <CanvasAccountAction key={agent} agent={agent} setup={setup} signedIn={signedIn} busy={busy} checking={loading || refreshing} />
      {installed && canChooseClientPath(agent) && <CanvasClientPathControls key={agent} client={agent} details
        disabled={busy || loading || refreshing || signingOut || setup.connectingDoubao} />}
      {capabilityNote && <p>{capabilityNote}</p>}
      {provider ? <NativeAccountNetworkSwitch key={agent} provider={provider} name={name} /> : null}
      <AuthorSupport context="about" />
    </div> : null}
  </div>
}
