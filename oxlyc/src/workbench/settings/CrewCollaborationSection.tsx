import React from 'react'
import { useTranslation } from 'react-i18next'
import type { CollaborationSettings, CollaborationSettingsPatch } from '../../../electron/settings/collaborationSettings'
import { DesignSwitch } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'

/** These switches also work when no project is open. */
export function CrewCollaborationSection(): React.JSX.Element | null {
  const { t } = useTranslation()
  const hintId = React.useId()
  const [settings, setSettings] = React.useState<CollaborationSettings | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [failed, setFailed] = React.useState(false)
  const pending = React.useRef(false)
  const sync = React.useCallback(async (patch?: CollaborationSettingsPatch) => {
    const api = getDesktopBridge()?.settings?.collaboration
    if (!api || pending.current) return
    pending.current = true
    setBusy(true)
    setFailed(false)
    if (!patch) setSettings(null)
    try {
      const stored = patch ? await api.set(patch) : await api.get()
      if (typeof stored?.a2aEnabled !== 'boolean' || typeof stored?.sessionSearchEnabled !== 'boolean') {
        throw new Error('Incomplete collaboration settings')
      }
      setSettings(stored)
    } catch {
      setFailed(true)
    } finally {
      pending.current = false
      setBusy(false)
    }
  }, [])

  React.useEffect(() => { void sync() }, [sync])
  if (!getDesktopBridge()?.settings?.collaboration) return null

  return (
    <div aria-busy={busy} className="border-t border-oxlyc-line p-3">
      {settings && <>
        <div className="flex items-center justify-between gap-3">
          <span className="text-body-sm text-oxlyc-ink">{t('settings.general.a2a')}</span>
          <DesignSwitch
            checked={settings.a2aEnabled}
            disabled={busy}
            aria-label={t('settings.general.a2a')}
            aria-describedby={hintId}
            onChange={(event) => void sync({ a2aEnabled: event.currentTarget.checked })}
          />
        </div>
        <p id={hintId} className="mt-1 text-caption leading-relaxed text-oxlyc-ink-60">{t('settings.general.a2aHint')}</p>
        {settings.sessionSearchEnabled && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-oxlyc-line pt-4">
            <p className="min-w-0 flex-[1_1_280px] text-caption leading-relaxed text-oxlyc-ink-60">
              {t('settings.general.legacySearchHint')}
            </p>
            <button
              type="button"
              className="rounded-pill border border-oxlyc-line px-3 py-2 text-caption text-oxlyc-ink hover:bg-oxlyc-ink-05 disabled:opacity-50"
              disabled={busy}
              onClick={() => void sync({ sessionSearchEnabled: false })}
            >{t('settings.general.revokeLegacySearch')}</button>
          </div>
        )}
      </>}
      {busy && <p role="status" className="text-caption text-oxlyc-ink-60">
        {t(settings ? 'settings.general.a2aApplying' : 'common.loading')}
      </p>}
      {failed && <p role="alert" className="text-caption text-workbench-danger">
        {t(settings ? 'settings.general.a2aApplyFailed' : 'settings.general.collaborationLoadFailed')}{' '}
        {!settings && <button type="button" className="underline" onClick={() => void sync()}>{t('common.retry')}</button>}
      </p>}
    </div>
  )
}
