import React from 'react'
import { useTranslation } from 'react-i18next'
import { NativeAccountPanel } from './NativeAccountPanel'
import { useAccountLoginState, type AccountId } from './useAccountLoginState'
import { useTextApis } from './textApiState'
import { nativeCanvasAgentChoices } from '../generationCanvas/agent/nativeCanvasAgents'

/** Loaded only after the compatibility switch is enabled and the user opens this section. */
export function LegacyNativeAccountSettings({ onOpenRoles }: { onOpenRoles: () => void }): React.JSX.Element {
  const { t } = useTranslation()
  const [selected, setSelected] = React.useState<AccountId>('workbuddy')
  const connection = useAccountLoginState()
  const textApis = useTextApis()
  const id = React.useId()
  const accounts = nativeCanvasAgentChoices.filter(item => ['codex', 'workbuddy', 'qoder', 'gemini', 'doubao'].includes(item.id))
    .map(item => ({ ...item, account: (item.id === 'gemini' ? 'antigravity' : item.id) as AccountId, name: item.id === 'gemini' ? 'Antigravity' : item.name }))
  return <section className="mt-4" data-legacy-native-accounts>
    <p className="mb-3 text-caption text-oxlyc-ink-60">{t('settings.connections.compatibility.activeHint')}</p>
    <div role="tablist" aria-label={t('settings.connections.compatibility.choose')} className="flex flex-wrap gap-2">
      {accounts.map(account => <button key={account.account} type="button" role="tab" id={`${id}-${account.account}`} aria-selected={selected === account.account}
        aria-controls={`${id}-panel`} onClick={() => setSelected(account.account)} className="rounded-oxlyc-sm border border-oxlyc-line px-3 py-2 text-caption text-oxlyc-ink aria-selected:border-oxlyc-accent">
        {account.name}
      </button>)}
    </div>
    <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-${selected}`} className="mt-4">
      <NativeAccountPanel key={selected} id={selected} connection={connection.native[selected]}
        onDoubaoPath={connection.updateDoubaoPath}
        isDefault={textApis.data?.selected?.vendorKey === `${selected}-agent` && textApis.data.selected.modelKey === `${selected}-agent`}
        onRefresh={() => { void connection.refresh(selected, true) }} onOpenRoles={onOpenRoles}
        onAction={(action, value) => { void connection.act(selected, action, value) }} />
    </div>
  </section>
}
