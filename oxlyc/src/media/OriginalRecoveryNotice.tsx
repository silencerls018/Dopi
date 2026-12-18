import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconPhoto } from '../vendor/tablerIcons'
import { canRecoverOriginal, recoverOriginal, subscribeOriginalRecovery } from './recoverOriginal'

export function OriginalRecoveryNotice({ url, readOnly, unavailable, onRecovered }: {
  url: string; readOnly: boolean; unavailable: boolean; onRecovered: () => void
}) {
  const { t } = useTranslation()
  const [state, setState] = React.useState<'idle' | 'searching' | 'not-found' | 'error'>('idle')
  React.useEffect(() => subscribeOriginalRecovery(url, onRecovered), [url, onRecovered])
  const searching = state === 'searching'
  const message = state === 'not-found' ? t('settings.performance.noMatch')
    : state === 'error' ? t('settings.performance.recoverFailed')
      : t(unavailable ? 'settings.performance.sourceUnavailable' : 'settings.performance.imageFailed')
  return <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-oxlyc-ink-05 px-3 text-center text-body-sm text-oxlyc-ink-60">
    <IconPhoto size={20} aria-hidden="true" />
    <span role="status">{message}</span>
    {!readOnly && canRecoverOriginal(url) && <button type="button" disabled={searching}
      className="pointer-events-auto rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-3 py-1.5 text-oxlyc-ink hover:border-oxlyc-accent disabled:opacity-60"
      onPointerDown={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}
      onClick={async event => {
        event.stopPropagation()
        setState('searching')
        try {
          if (await recoverOriginal(url) === 'not-found') setState('not-found')
          else setState('idle')
        } catch { setState('error') }
      }}>{t(searching ? 'settings.performance.searching' : 'settings.performance.recoverImage')}</button>}
  </div>
}
