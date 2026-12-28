import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconRefresh, IconMessageCircle, IconMovie } from '@tabler/icons-react'
import { cn } from '../../utils/cn'
import { accountButton } from './accountStyles'
import { CanvasAgentConnectionPanel } from './CanvasAgentConnectionPanel'
import { useCanvasAgentConnections } from './useCanvasAgentConnections'
import { canvasAgentConnectionState } from './canvasAgentSetup'
import { nativeCanvasAgentChoices } from '../generationCanvas/agent/nativeCanvasAgents'
import { isNativeCanvasAgent, type NativeCanvasAgent } from '../../../electron/shared/nativeCanvas'
import libtvLogo from '../../assets/account-login/libtv.png'
// Official website icons, copied unchanged; provenance: assets/account-login/official-media-icons.json.
import tapnowLogo from '../../assets/account-login/tapnow.png'
import { TapnowSettingsSection } from './TapnowSettingsSection'
import oiioiiLogo from '../../assets/account-login/oiioii.ico'
import { OiioiiSettingsSection } from './OiioiiSettingsSection'
import updreamLogo from '../../assets/account-login/updream.png'
import { UpdreamSettingsSection } from './UpdreamSettingsSection'
import { MediaCliSettingsSection } from './MediaCliSettingsSection'
import xiaoyunqueLogo from '../../assets/account-login/xiaoyunque.png'
import nadouLogo from '../../assets/account-login/nadou.ico'
import type { MediaCliProvider } from '../../../electron/catalog/mediaCliContract'
import type { CreativeProvider } from '../../../electron/catalog/creativeMediaContract'
import { CreativeMediaSettingsSection } from './CreativeMediaSettingsSection'
import flovaLogo from '../../assets/account-login/flova.png'
import sekoLogo from '../../assets/account-login/seko.png'
import skyworkLogo from '../../assets/account-login/skywork.ico'
import { LibtvConnectionSection } from './LibtvConnectionSection'
import type { LibtvConnection } from './useLibtvConnection'

const accounts = nativeCanvasAgentChoices
type AccountSelection = NativeCanvasAgent | 'libtv' | 'tapnow' | 'oiioii' | 'updream' | MediaCliProvider | CreativeProvider

export function AccountLoginSettings({ libtvConnection, initialAccount = 'workbuddy', active = true }: { libtvConnection?: LibtvConnection; initialAccount?: AccountSelection; active?: boolean }): React.JSX.Element {
  const { t } = useTranslation()
  const [selected, setSelected] = React.useState<AccountSelection>(initialAccount)
  const [visited, setVisited] = React.useState<AccountSelection[]>([initialAccount])
  const selectProvider = (id: AccountSelection) => {
    setSelected(id)
    setVisited(current => current.includes(id) ? current : [...current, id])
  }
  const providers = [...accounts, ...(libtvConnection ? [{ id: 'libtv' as const, name: 'LibTV', logo: libtvLogo }] : []),
    { id: 'tapnow' as const, name: 'TapNow', logo: tapnowLogo }, { id: 'oiioii' as const, name: 'OiiOii', logo: oiioiiLogo },
    { id: 'updream' as const, name: 'Updream', logo: updreamLogo },
    { id: 'xiaoyunque' as const, name: '小云雀', logo: xiaoyunqueLogo }, { id: 'nadou' as const, name: '纳逗 Pro', logo: nadouLogo },
    { id: 'flova' as const, name: 'Flova', logo: flovaLogo }, { id: 'seko' as const, name: 'Seko', logo: sekoLogo }, { id: 'skywork' as const, name: '天工 · Skywork', logo: skyworkLogo }]
  const groups = [
    { key: 'text', icon: IconMessageCircle, providers: providers.slice(0, accounts.length) },
    { key: 'media', icon: IconMovie, providers: providers.slice(accounts.length) },
  ] as const
  const id = React.useId()
  const connections = useCanvasAgentConnections(isNativeCanvasAgent(selected) ? selected : null, active)
  const tabs = React.useRef<HTMLDivElement>(null)
  const onKeyDown = (event: React.KeyboardEvent) => {
    const target = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('[data-account-tab]') : null
    if (!target) return
    const current = providers.findIndex(account => account.id === target.dataset.accountTab)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? providers.length - 1
      : event.key === 'ArrowRight' ? (current + 1) % providers.length : event.key === 'ArrowLeft' ? (current + providers.length - 1) % providers.length : -1
    if (next < 0) return
    event.preventDefault()
    const account = providers[next]
    selectProvider(account.id)
    tabs.current?.querySelector<HTMLButtonElement>(`[data-account-tab="${account.id}"]`)?.focus()
  }
  return <section className="account-connections" aria-labelledby={`${id}-title`} data-account-login-settings>
    <div className="account-connections-heading"><div>
    <h3 id={`${id}-title`} className="text-body-sm font-semibold text-oxlyc-ink">{t('settings.connections.accounts')}</h3>
    <p className="mt-1 text-caption leading-relaxed text-oxlyc-ink-60">{t('settings.connections.accountsHint')}</p>
    </div><div>
      <button type="button" className={accountButton} disabled={connections.busy || !connections.available} onClick={() => { void connections.scan() }}>
        <IconRefresh size={14} stroke={1.5} aria-hidden="true" />{t(connections.busy ? 'settings.connections.canvasAgents.states.checking' : 'settings.connections.scanTextAccounts')}
      </button>
    </div></div>
      <div ref={tabs} onKeyDown={onKeyDown} className="account-provider-groups">
      {groups.map(group => { const Icon = group.icon; return <div role="presentation" className="account-provider-group" data-account-group={group.key} key={group.key}>
        <div className="account-provider-group-heading"><div>
          <h4 id={`${id}-${group.key}-title`}><Icon size={17} stroke={1.6} aria-hidden="true" />{t(`settings.connections.groups.${group.key}.title`)}</h4>
          <p>{t(`settings.connections.groups.${group.key}.hint`)}</p>
        </div></div>
        <div role="tablist" aria-labelledby={`${id}-${group.key}-title`} className="account-provider-grid">
        {group.providers.map((account, index) => <button key={account.id} type="button" id={`${id}-${account.id}-tab`} data-account-tab={account.id} role="tab" aria-label={account.id === 'libtv' ? t('settings.connections.accountProvider', { name: account.name }) : account.name}
            aria-controls={`${id}-${account.id}-panel`} aria-describedby={`${id}-${group.key}-title`} aria-selected={selected === account.id} tabIndex={selected === account.id || index === 0 && !group.providers.some(item => item.id === selected) ? 0 : -1}
            onClick={() => selectProvider(account.id)} className="account-provider">
            <span className={cn('account-provider-logo', account.id === 'libtv' && 'account-provider-logo-libtv')}><img src={account.logo} alt="" /></span>
            <strong>{account.name}</strong><small>{account.id === 'zcode' && connections.setup.clients.zcode?.progress
              ? t(`settings.connections.canvasAgents.${connections.setup.clients.zcode.progress.phase}`)
              : isNativeCanvasAgent(account.id)
              ? t(`settings.connections.canvasAgents.states.${connections.connections[account.id].pending ? 'checking' : canvasAgentConnectionState(connections.connections[account.id].status, connections.connections[account.id].error)}`)
              : t(`settings.connections.${account.id === 'seko' ? 'videoOnly' : account.id === 'skywork' ? 'imageOnly' : 'media'}`)}</small>
          </button>)}
        </div>
        {group.key === 'text' && isNativeCanvasAgent(selected) ? <div className="account-provider-details" id={`${id}-${selected}-panel`} role="tabpanel" aria-labelledby={`${id}-${selected}-tab`}>
          <CanvasAgentConnectionPanel key={selected} agent={selected} connection={connections.connections[selected]} clientSetup={connections.setup} available={connections.available}
            onVerify={() => { void connections.refresh(selected, true) }} onLogin={() => { void connections.login(selected) }} />
        </div> : null}
      </div> })}
      </div>
    <div className="account-provider-details" hidden={isNativeCanvasAgent(selected)}>
      <div id={`${id}-tapnow-panel`} role="tabpanel" aria-labelledby={`${id}-tapnow-tab`} hidden={selected !== 'tapnow'}>
        {visited.includes('tapnow') ? <TapnowSettingsSection active={active && selected === 'tapnow'} /> : null}
      </div>
      {(['flova', 'seko', 'skywork'] as const).map(provider => <div key={provider} id={`${id}-${provider}-panel`} role="tabpanel" aria-labelledby={`${id}-${provider}-tab`} hidden={selected !== provider}>
        {visited.includes(provider) ? <CreativeMediaSettingsSection provider={provider} active={selected === provider} /> : null}
      </div>)}
      {(['xiaoyunque', 'nadou'] as const).map(provider => <div key={provider} id={`${id}-${provider}-panel`} role="tabpanel" aria-labelledby={`${id}-${provider}-tab`} hidden={selected !== provider}>
        {visited.includes(provider) ? <MediaCliSettingsSection provider={provider} active={selected === provider} /> : null}
      </div>)}
      <div id={`${id}-oiioii-panel`} role="tabpanel" aria-labelledby={`${id}-oiioii-tab`} hidden={selected !== 'oiioii'}>
        {visited.includes('oiioii') ? <OiioiiSettingsSection /> : null}
      </div>
      <div id={`${id}-updream-panel`} role="tabpanel" aria-labelledby={`${id}-updream-tab`} hidden={selected !== 'updream'}>
        {visited.includes('updream') ? <UpdreamSettingsSection active={active && selected === 'updream'} /> : null}
      </div>
      {libtvConnection ? <div id={`${id}-libtv-panel`} role="tabpanel" aria-labelledby={`${id}-libtv-tab`} hidden={selected !== 'libtv'}>
        {visited.includes('libtv') ? <LibtvConnectionSection connection={libtvConnection} /> : null}
      </div> : null}
    </div>
  </section>
}
