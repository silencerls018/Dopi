import React from 'react'
import { useTranslation } from 'react-i18next'
import { DesignSwitch } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import { notifyNativeMediaRefresh } from '../../config/modelCatalogCache'
import { watchMediaModelCatalog } from '../../config/nativeMediaRefresh'
import { doubaoMediaPreview } from '../../../electron/ai/nativeMedia/doubaoModels'
import { nativeMediaVendorKey, type NativeMediaKind, type NativeMediaModel, type NativeMediaProvider, type NativeMediaStatus } from '../../desktop/nativeMediaBridgeTypes'
import { listWorkbenchModelCatalogModels, listWorkbenchModelCatalogVendors } from '../api/modelCatalogApi'

function VideoReferenceLimits({ model, preview = false }: { model?: NativeMediaModel; preview?: boolean }) {
  const { t } = useTranslation()
  if (!model?.modes?.includes('image_to_video')) return null
  const labels = [
    model.maxReferences && t('settings.nativeMedia.doubao.images', { n: model.maxReferences }),
    model.maxVideoReferences && t('settings.nativeMedia.doubao.videos', { n: model.maxVideoReferences }),
    model.maxAudioReferences && t('settings.nativeMedia.doubao.audios', { n: model.maxAudioReferences }),
  ].filter(Boolean)
  if (!labels.length) return null
  return <span className="block text-caption text-oxlyc-ink-60">
    {t(preview ? 'settings.nativeMedia.doubao.modelLimit' : 'settings.nativeMedia.doubao.referenceLimit')} · {labels.join(' / ')}
  </span>
}

// Opening the local agent panel only reads saved preferences. Verifying the
// connection explicitly enables the live media probe.
async function savedDoubaoSwitches(includeModels: boolean): Promise<NativeMediaStatus> {
  const vendors = await listWorkbenchModelCatalogVendors()
  const capabilities = await Promise.all((['image', 'video'] as const).map(async kind => {
    const vendorKey = nativeMediaVendorKey('doubao', kind)
    const vendor = vendors.find(row => row.key === vendorKey)
    // Saved model labels are optional. A failed read must not hide a switch
    // the user may need to turn off while offline.
    const rows = includeModels && vendor ? await listWorkbenchModelCatalogModels({ vendorKey, enabled: true }).catch(() => []) : []
    const models = rows.flatMap(row => {
      const native = (row.meta as { nativeMedia?: NativeMediaModel & { available?: boolean } } | undefined)?.nativeMedia
      return row.vendorKey === vendorKey && row.enabled && native?.name && native.available !== false ? [native] : []
    })
    return { kind, vendorKey, supported: true, available: false, reason: '', models, enabled: !!vendor?.enabled }
  }))
  return { provider: 'doubao', version: '', capabilities }
}

// This local preference is available before login and never probes the desktop.
function DoubaoProjectChatSwitch({ preference }: { preference: (enabled?: boolean) => Promise<boolean> }) {
  const { t } = useTranslation()
  const hintId = React.useId()
  const [enabled, setEnabled] = React.useState<boolean>()
  const [busy, setBusy] = React.useState(true)
  const [failed, setFailed] = React.useState(false)
  const locked = React.useRef(false)
  const sync = React.useCallback(async (next?: boolean) => {
    if (locked.current) return
    locked.current = true
    setBusy(true)
    setFailed(false)
    try { setEnabled(await (next === undefined ? preference() : preference(next))) }
    catch { setFailed(true) }
    finally { locked.current = false; setBusy(false) }
  }, [preference])
  React.useEffect(() => { void sync() }, [sync])
  return <div className="mt-4 border-t border-oxlyc-line-soft pt-3">
    <div className="flex items-center justify-between gap-3">
      <div className="text-body-sm font-medium text-oxlyc-ink">{t('settings.nativeMedia.doubao.projectChat')}</div>
      <DesignSwitch checked={enabled === true} disabled={busy || enabled === undefined}
        aria-label={t('settings.nativeMedia.doubao.projectChat')} aria-describedby={hintId}
        onChange={event => { void sync(event.currentTarget.checked) }} />
    </div>
    <p id={hintId} className="mt-1 text-caption leading-relaxed text-oxlyc-ink-60">
      {enabled === undefined ? (busy ? t('common.loading') : '') :
        t(enabled ? 'settings.nativeMedia.doubao.projectChatOn' : 'settings.nativeMedia.doubao.projectChatOff')}
    </p>
    {failed ? <p role="alert" className="mt-1 text-caption text-workbench-danger">
      {t(enabled === undefined ? 'settings.nativeMedia.doubao.readFailed' : 'settings.nativeMedia.doubao.saveFailed')}{' '}
      <button type="button" className="underline" onClick={() => { void sync(enabled === undefined ? undefined : !enabled) }}>{t('common.retry')}</button>
      {enabled === undefined ? <button type="button" className="ml-3 underline" onClick={() => { void sync(true) }}>
        {t('settings.nativeMedia.doubao.restoreProjectChat')}
      </button> : null}
    </p> : null}
  </div>
}

export function NativeMediaSettings({ provider, loggedIn, savedOnly = false }: {
  provider: NativeMediaProvider; loggedIn: boolean; savedOnly?: boolean
}): React.JSX.Element | null {
  const { t } = useTranslation()
  const api = getDesktopBridge()?.nativeMedia
  const [status, setStatus] = React.useState<NativeMediaStatus | null>(null)
  const [checking, setChecking] = React.useState(false)
  const [saving, setSaving] = React.useState(false)
  const busy = checking || saving
  const [error, setError] = React.useState('')
  const alive = React.useRef(true)
  const locked = React.useRef(false)
  const refreshId = React.useRef<symbol>(undefined)
  const writeId = React.useRef(0)
  const refresh = React.useCallback(async (force = false) => {
    if (!api || locked.current) return
    const id = Symbol(), before = writeId.current
    refreshId.current = id
    setChecking(true); setError('')
    try {
      const next = await api.status(provider, force)
      if (id !== refreshId.current) return
      const changed = before !== writeId.current
      setStatus(previous => previous?.provider === provider && (next.menuUnavailable || changed)
        ? { ...next, capabilities: next.capabilities.map(cap => {
          const saved = previous.capabilities.find(row => row.kind === cap.kind)
          return { ...cap, ...(changed && saved && { enabled: saved.enabled }),
            ...(next.menuUnavailable && { models: saved?.models ?? [], lockedModels: saved?.lockedModels }) }
        }) }
        : next)
      if (!next.menuUnavailable) notifyNativeMediaRefresh()
    } catch (e) { if (id === refreshId.current) setError(e instanceof Error ? e.message : String(e)) }
    finally { if (id === refreshId.current) setChecking(false) }
  }, [api, provider])
  React.useEffect(() => {
    alive.current = true
    let active = true
    if (api && provider === 'doubao') {
      setError('')
      // While the live menu loads, saved switches can still be turned off.
      void savedDoubaoSwitches(savedOnly).then(next => { if (active) setStatus(previous => savedOnly ? next : previous ?? next) })
        .catch(reason => { if (active && savedOnly) setError(reason instanceof Error ? reason.message : String(reason)) })
    }
    if (!savedOnly || provider !== 'doubao') void refresh(provider === 'doubao')
    return () => { active = false; alive.current = false; refreshId.current = undefined }
  }, [api, provider, refresh, loggedIn, savedOnly])
  React.useEffect(() => {
    if (provider !== 'doubao' || savedOnly || !loggedIn || checking) return
    return watchMediaModelCatalog(next => {
      if (!locked.current && alive.current) setStatus(next)
    }, true)
  }, [provider, savedOnly, loggedIn, checking])
  const toggle = async (kind: NativeMediaKind, enabled: boolean) => {
    if (!api || locked.current) return
    locked.current = true; setSaving(true); setError('')
    try {
      const next = await api.setEnabled(provider, kind, enabled)
      if (alive.current) {
        writeId.current++
        setStatus(previous => provider === 'doubao' && !enabled && previous?.provider === provider
          ? { ...previous, capabilities: previous.capabilities.map(cap => cap.kind === kind ? { ...cap, enabled: false } : cap) }
          : next)
      }
    } catch (e) { if (alive.current) setError(e instanceof Error ? e.message : String(e)) }
    finally {
      locked.current = false
      if (alive.current) setSaving(false)
      // A rejected toggle can also remove a disconnected account from the catalog.
      notifyNativeMediaRefresh()
    }
  }
  if (!api) return null
  if (provider === 'doubao') {
    const reason = [...new Set(status?.capabilities.map(cap => cap.reason).filter(Boolean))].join(' ')
    return <section className="mt-4 border-t border-oxlyc-line-soft pt-3" data-native-media={provider} aria-label={t('settings.nativeMedia.title')}>
      <div className="flex flex-wrap gap-6">
        {(['image', 'video'] as const).map(kind => {
          const cap = status?.capabilities.find(c => c.kind === kind)
          return <div key={kind} className="min-w-52 flex-1">
            <div className="flex items-center justify-between gap-3">
              <div className="text-body-sm font-medium text-oxlyc-ink">{t(`settings.nativeMedia.doubao.${kind}`)}</div>
              <DesignSwitch checked={cap?.enabled === true} disabled={saving || !cap || (!cap.enabled && (checking || savedOnly || !cap.available))}
                aria-label={t(`settings.nativeMedia.doubao.${kind}`)} onChange={event => { void toggle(kind, event.currentTarget.checked) }} />
            </div>
            {cap?.models.length ? <div className="mt-2 flex flex-wrap gap-1.5 text-caption text-oxlyc-ink-80">
              {cap.models.map(model => <span key={model.id} className="rounded-oxlyc-sm bg-oxlyc-ink-05 px-2 py-1">
                <span>{model.name}</span>
                {kind === 'video' && <VideoReferenceLimits model={model} />}
              </span>)}
            </div> : null}
            {cap?.lockedModels?.length ? <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-oxlyc-ink-60">
              <span className="rounded-oxlyc-sm bg-oxlyc-accent-soft px-1.5 py-0.5 text-oxlyc-accent">{t('settings.nativeMedia.doubao.upgrade')}</span>
              {cap.lockedModels.map(name => <span key={name}>
                <span>{name}</span>
                {kind === 'video' && <VideoReferenceLimits preview model={doubaoMediaPreview('video', name.toLowerCase().replace(/\s+/g, '-'))} />}
              </span>)}
              {kind === 'video' && <span className="w-full">{t('settings.nativeMedia.doubao.actualLimit')}</span>}
            </div> : null}
          </div>
        })}
      </div>
      {api.doubaoProjectChat ? <DoubaoProjectChatSwitch preference={api.doubaoProjectChat} /> : null}
      <p className="mt-3 text-caption leading-relaxed text-oxlyc-ink-60">
        {savedOnly ? t('settings.nativeMedia.doubao.saved') : t('settings.nativeMedia.doubao.hint')}{' '}
        {t('settings.nativeMedia.doubao.quota')}
      </p>
      {error || reason ? <p role="alert" className="mt-1 text-caption text-workbench-danger">{error || reason}</p> : null}
    </section>
  }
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
