import React from 'react'
import { useTranslation } from 'react-i18next'
import { DesignModal } from '../../design'
import { deferredView } from '../../ui/deferredView'
import type { SettingsDialog } from './SettingsDialog'

const settings = deferredView(async () => (await import('./SettingsDialog')).SettingsDialog)

// The canvas and project library stay mounted during the first disk read.
// Closing a pending dialog must not reopen it, even if the load finishes later.
export function SettingsEntry(props: React.ComponentProps<typeof SettingsDialog>) {
  const { t } = useTranslation()
  const { view: Dialog, error } = settings.useView()
  React.useEffect(() => {
    if (error) console.error('Failed to load settings', error)
  }, [error])

  if (Dialog) return <Dialog {...props} />
  return (
    <DesignModal opened centered zIndex={9000} title={t('settings.title')} onClose={props.onClose}
      closeButtonProps={{ 'aria-label': t('common.close') }}>
      {error
        ? <span role="alert">{t('errors.chunkFailed', { label: t('settings.title') })}</span>
        : <span role="status">{t('common.loading')}</span>}
    </DesignModal>
  )
}
