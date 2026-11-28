import React from 'react'
import { useTranslation } from 'react-i18next'
import { DesignSwitch } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import { notifyModelOptionsRefresh } from '../../config/modelCatalogCache'
import type { NativeMediaKind, NativeMediaProvider, NativeMediaStatus } from '../../desktop/nativeMediaBridgeTypes'

export function NativeMediaSettings({ provider, loggedIn }: { provider: NativeMediaProvider; loggedIn: boolean }): JSX.Element | null {
  const { t } = useTranslation()
  const api = getDesktopBridge()?.nativeMedia
  const [status, setStatus] = React.useState<NativeMediaStatus | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState('')
  const alive = React.useRef(true)
  const locked = React.useRef(false)
  const refresh = React.useCallback(async (force = false) => {
    if (!api || locked.current) return
    locked.current = true; setBusy(true); setError('')
    try { const next = await api.status(provider, force); if (alive.current) setStatus(next)
      notifyModelOptionsRefresh()
      window.dispatchEvent(new CustomEvent('oxlyc-model-catalog-changed'))
    } catch (e) { if (alive.current) setError(e instanceof Error ? e.message : String(e)) }
    finally { locked.current = false; if (alive.current) setBusy(false) }
  }, [api, provider])
  React.useEffect(() => { alive.current = true; void refresh(); return () => { alive.current = false } }, [refresh, loggedIn])
  const toggle = async (kind: NativeMediaKind, enabled: boolean) => {
    if (!api || locked.current) return
    locked.current = true; setBusy(true); setError('')
    try { const next = await api.setEnabled(provider, kind, enabled); if (alive.current) setStatus(next)
      notifyModelOptionsRefresh()
      window.dispatchEvent(new CustomEvent('oxlyc-model-catalog-changed'))
    } catch (e) { if (alive.current) setError(e instanceof Error ? e.message : String(e)) }
    finally { locked.current = false; if (alive.current) setBusy(false) }
  }
  if (!api) return null
  return <section className="mt-5 border-t border-oxlyc-line-soft pt-4" data-native-media={provider} aria-label={t('settings.nativeMedia.title')}>
    <div className="flex items-center justify-between gap-3">
      <h4 className="text-body-sm font-semibold text-oxlyc-ink">{t('settings.nativeMedia.title')}</h4>
      <button type="button" className="text-caption text-oxlyc-accent disabled:opacity-50" disabled={busy} onClick={() => { void refresh(true) }}>{t(busy ? 'settings.nativeMedia.checking' : 'settings.nativeMedia.refresh')}</button>
    </div>
    <p className="mt-1 text-caption leading-relaxed text-oxlyc-ink-60">{t('settings.nativeMedia.hint')}</p>
    {(['image', 'video'] as const).map(kind => {
      const cap = status?.capabilities.find(c => c.kind === kind)
      return <div key={kind} className="mt-3 flex items-start justify-between gap-4">
        <div className="min-w-0"><div className="text-caption font-medium text-oxlyc-ink">{t(`settings.nativeMedia.${kind}`)}</div>
          <p className="mt-1 text-caption text-oxlyc-ink-60">{cap ? cap.reason || t(cap.enabled ? 'settings.nativeMedia.visible' : 'settings.nativeMedia.hidden') : t('settings.nativeMedia.checking')}</p>
          {cap?.available && cap.models.length > 0 ? <p className="mt-1 text-caption text-oxlyc-ink-40">{cap.models.map(m => m.id === 'default' ? t('settings.nativeMedia.defaultModel') : m.name).join(' · ')}</p> : null}
        </div>
        <DesignSwitch checked={cap?.enabled === true} disabled={busy || !cap || (!cap.available && !cap.enabled)}
          aria-label={t(`settings.nativeMedia.enable${kind === 'image' ? 'Image' : 'Video'}`, { provider })}
          onChange={event => { void toggle(kind, event.currentTarget.checked) }} />
      </div>
    })}
    {error ? <p role="alert" className="mt-2 text-caption text-workbench-danger">{error}</p> : null}
    <p className="mt-3 text-caption text-oxlyc-ink-40">{t('settings.nativeMedia.updateHint')}{status?.version ? ` · ${status.version}` : ''}</p>
  </section>
}
