import React from 'react'
import { IconChevronDown } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import type { CollaborationSettings, CollaborationSettingsPatch } from '../../../electron/settings/collaborationSettings'
import { DesignSwitch } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'

/** Applies to the whole crew, independently of the selected role's editor. */
export function CrewCollaborationSection(): JSX.Element | null {
  const { t } = useTranslation()
  const api = getDesktopBridge()?.settings?.collaboration
  const panelId = React.useId()
  const hintId = React.useId()
  const [open, setOpen] = React.useState(false)
  const [settings, setSettings] = React.useState<CollaborationSettings | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [failed, setFailed] = React.useState(false)
  const pending = React.useRef(false)
  if (!api) return null

  const sync = async (patch?: CollaborationSettingsPatch) => {
    if (pending.current || (patch && !settings)) return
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
  }

  return (
    <section className="mt-6 rounded-oxlyc border border-oxlyc-line bg-oxlyc-paper" data-crew-collaboration>
      <button
        type="button"
        aria-controls={panelId}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 rounded-oxlyc p-4 text-left text-body-sm font-medium text-oxlyc-ink hover:bg-oxlyc-ink-05"
        onClick={() => {
          setOpen(!open)
          if (!open) void sync()
        }}
      >
        {t('settings.general.crewAdvanced')}
        <IconChevronDown size={16} aria-hidden="true" className={open ? 'rotate-180' : undefined} />
      </button>
      <div hidden={!open} id={panelId} aria-busy={busy} className="border-t border-oxlyc-line p-4">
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
    </section>
  )
}
