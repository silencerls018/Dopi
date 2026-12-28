import React from 'react'
import { useTranslation } from 'react-i18next'
import { DesignSwitch } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import type { NativeAccountNetworkState, NativeNetworkProvider } from '../../../electron/ai/nativeAccountNetworkTypes'

export function NativeAccountNetworkSwitch({ provider, name }: { provider: NativeNetworkProvider; name: string }): React.JSX.Element {
  const { t } = useTranslation()
  const api = getDesktopBridge()?.nativeAccountNetwork
  const [state, setState] = React.useState<NativeAccountNetworkState | null>(null)
  const [pending, setPending] = React.useState<boolean | null>(null)
  const [error, setError] = React.useState('')
  const [saved, setSaved] = React.useState(false)
  const alive = React.useRef(false)
  const locked = React.useRef(false)
  const load = React.useCallback(async () => {
    if (!api || locked.current) return
    locked.current = true
    try {
      const next = await api.get(provider)
      if (alive.current) { setState(next); setError('') }
    } catch (reason) { if (alive.current) setError(String(reason instanceof Error ? reason.message : reason)) }
    finally { locked.current = false }
  }, [api, provider])
  React.useEffect(() => {
    alive.current = true
    void load()
    window.addEventListener('focus', load)
    return () => { alive.current = false; window.removeEventListener('focus', load) }
  }, [load])
  const save = async (checked: boolean) => {
    if (!api || locked.current) return
    locked.current = true; setPending(checked); setError(''); setSaved(false)
    try {
      const next = await api.set(provider, checked)
      if (alive.current) { setState(next); setSaved(true) }
    } catch (reason) { if (alive.current) setError(String(reason instanceof Error ? reason.message : reason)) }
    finally { locked.current = false; if (alive.current) setPending(null) }
  }
  const follows = pending ?? state?.followGlobalProxy
  return <div className="max-w-56 text-right" data-account-network={provider}>
    <label className="flex items-center justify-end gap-2 text-caption text-oxlyc-ink-60">
      <span>{t('settings.textApi.accounts.followGlobalProxy')}</span>
      <DesignSwitch checked={follows === true} disabled={!api || !state || pending !== null}
        aria-label={t('settings.textApi.accounts.followGlobalProxyProvider', { name })}
        onChange={event => { void save(event.currentTarget.checked) }} />
    </label>
    <p className="mt-1 text-micro text-oxlyc-ink-60" title={t('settings.textApi.accounts.networkScope')}>
      {state ? t(follows ? 'settings.textApi.accounts.networkGlobal' : 'settings.textApi.accounts.networkDirect') : ''}
    </p>
    <div role="status" className="text-micro text-oxlyc-ink-60">
      {error ? <button type="button" className="text-workbench-danger underline" onClick={() => { void load() }}>{t('settings.textApi.accounts.networkRetry')}</button>
        : pending !== null ? t('settings.textApi.accounts.saving') : saved ? t('settings.textApi.accounts.networkSaved') : ''}
    </div>
  </div>
}
