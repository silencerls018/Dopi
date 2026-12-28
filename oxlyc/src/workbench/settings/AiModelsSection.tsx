import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconKey, IconUserCheck } from '@tabler/icons-react'
import { AccountLoginSettings } from './AccountLoginSettings'
import { ModelApiSettingsSection } from './ModelApiSettingsSection'
import { GeneralTextApiSettings } from './TextApiSettings'
import { ProjectRoleApis } from './ProjectRoleApis'
import { NativeTextCompatibilitySettings } from './NativeTextCompatibilitySettings'
import { useLibtvConnection } from './useLibtvConnection'
import './modelConnections.css'

type Props = {
  openProjectApis?: boolean
  initialAccount?: 'libtv' | 'doubao' | 'tapnow' | 'updream'
  view: 'accounts' | 'api'
  onViewChange: (view: 'accounts' | 'api') => void
}

export function AiModelsSection({ openProjectApis, initialAccount, view, onViewChange }: Props): React.JSX.Element {
  const { t } = useTranslation()
  const id = React.useId()
  const libtvConnection = useLibtvConnection()
  const [apiVisited, setApiVisited] = React.useState(view === 'api')
  const [accountsVisited, setAccountsVisited] = React.useState(view === 'accounts')
  const [apiRequest, setApiRequest] = React.useState(0)
  React.useEffect(() => { if (view === 'api') setApiVisited(true) }, [view])
  React.useEffect(() => { if (view === 'accounts') setAccountsVisited(true) }, [view])
  return <div className="model-connections" data-settings-section="ai-models">
    <div className="connection-methods" role="tablist" aria-label={t('settings.connections.chooseMethod')}>
      {(['accounts', 'api'] as const).map(item => {
        const Icon = item === 'accounts' ? IconUserCheck : IconKey
        return <button key={item} type="button" role="tab" id={id + '-' + item + '-tab'} aria-selected={view === item} aria-controls={id + '-' + item} tabIndex={view === item ? 0 : -1}
          onKeyDown={event => { if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) { event.preventDefault(); const next = event.key === 'Home' ? 'accounts' : event.key === 'End' ? 'api' : view === 'api' ? 'accounts' : 'api'; onViewChange(next); document.getElementById(id + '-' + next + '-tab')?.focus() } }}
          onClick={() => onViewChange(item)}><Icon size={17} aria-hidden /><span>{t('settings.connections.' + item)}</span></button>
      })}
    </div>
    {accountsVisited || view === 'accounts' ? <div id={id + '-accounts'} role="tabpanel" aria-labelledby={id + '-accounts-tab'} hidden={view !== 'accounts'}>
      <AccountLoginSettings libtvConnection={libtvConnection} initialAccount={initialAccount} active={view === 'accounts'} />
    </div> : null}
    {apiVisited || view === 'api' ? <div id={id + '-api'} role="tabpanel" aria-labelledby={id + '-api-tab'} hidden={view !== 'api'}>
      <GeneralTextApiSettings compact />
      <ProjectRoleApis defaultOpen={openProjectApis} request={apiRequest} />
      <ModelApiSettingsSection />
    </div> : null}
    <NativeTextCompatibilitySettings onOpenRoles={() => {
      onViewChange('api')
      setApiRequest(value => value + 1)
    }} />
  </div>
}
