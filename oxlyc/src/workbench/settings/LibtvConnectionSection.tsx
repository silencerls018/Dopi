import { uiText } from '../../../electron/i18n/uiText'
import React from 'react'
import { useTranslation } from 'react-i18next'
import { LibtvIcon } from '../../ui/onboarding/LibtvIcon'
import { LibtvSettingsSection } from './LibtvSettingsSection'
import type { LibtvConnection } from './useLibtvConnection'

export function LibtvConnectionSection({ connection }: { connection: LibtvConnection }): JSX.Element {
  const { t } = useTranslation()
  return <section className="connection-libtv-panel" data-libtv-connection>
    <div className="mb-5 flex items-center gap-3 border-b border-oxlyc-line pb-5">
      <LibtvIcon size={40} />
      <div className="min-w-0 flex-1"><h3 className="text-body-sm font-semibold text-oxlyc-ink">{uiText('libtv')}</h3><p className="mt-1 text-caption text-oxlyc-ink-60">{t(`settings.libtv.${connection.connected ? 'connectedHint' : 'connectHint'}`)}</p></div>
    </div>
    {connection.error ? <p role="alert" className="mt-3 text-caption text-workbench-danger">{t('settings.libtv.connectionFailed')} <button type="button" onClick={() => void connection.refresh()} className="bg-transparent underline">{t('settings.libtv.refresh')}</button></p> : null}
    <LibtvSettingsSection connection={connection} />
  </section>
}
