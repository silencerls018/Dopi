import React from 'react'
import { IconDownload, IconFolder } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { DesignButton, DesignSwitch } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'

type Prefs = { enabled: boolean; dir: string }

/** Read when the file panel mounts. Never save a placeholder over a pending read. */
export function AutoSaveSection(): React.JSX.Element {
  const { t } = useTranslation()
  const api = getDesktopBridge()?.assets
  const [prefs, setPrefs] = React.useState<Prefs>()
  const [pending, setPending] = React.useState(true)
  const [failed, setFailed] = React.useState(false)
  const [attempt, reload] = React.useReducer(n => n + 1, 0)
  const active = React.useRef(false)
  const locked = React.useRef(false)

  React.useEffect(() => {
    let cancelled = false
    active.current = true
    setPending(true)
    setFailed(false)
    async function read() {
      const value = await api?.getAutoSavePrefs?.()
      if (!value || !api?.setAutoSavePrefs) throw new Error('Auto-save unavailable')
      if (!cancelled) setPrefs(value)
    }
    void read().catch(() => { if (!cancelled) setFailed(true) })
      .finally(() => { if (!cancelled) setPending(false) })
    return () => { active.current = false; cancelled = true }
  }, [api, attempt])

  async function update(enabled: boolean, pickFolder = false) {
    if (!prefs || pending || !api?.setAutoSavePrefs || locked.current) return
    locked.current = true
    setPending(true)
    setFailed(false)
    try {
      const dir = pickFolder ? (await api.pickSaveDir?.())?.dir : prefs.dir
      if (!active.current || dir === undefined || (pickFolder && !dir)) return
      const saved = await api.setAutoSavePrefs({ enabled, dir })
      if (!active.current) return
      setPrefs(saved)
      if (saved.enabled !== enabled || saved.dir !== dir.trim()) setFailed(true)
    } catch {
      if (active.current) setFailed(true)
    } finally {
      locked.current = false
      if (active.current) setPending(false)
    }
  }

  return <section className="settings-file" data-settings-auto-save aria-busy={pending}>
    <div className="flex items-center justify-between gap-3">
      <h2 className="settings-file__label"><IconDownload size={18} stroke={1.7} aria-hidden="true" />{t('settings.file.autoSave')}</h2>
      <DesignSwitch checked={prefs?.enabled ?? false} disabled={!prefs || pending}
        onChange={event => void update(event.currentTarget.checked)} aria-label={t('settings.file.autoSave')} />
    </div>
    <p className="settings-file__hint">{t('settings.file.autoSaveHint')}</p>
    <div className="settings-file__row">
      <div className="settings-file__path" data-disabled={!prefs?.enabled} title={prefs?.dir || undefined}>
        <span>{t('settings.file.saveTo')}</span>
        {prefs ? prefs.dir || t('settings.file.noDir') : '—'}
      </div>
      <DesignButton type="button" variant="default" disabled={!prefs?.enabled || pending || !api?.pickSaveDir}
        onClick={() => void update(true, true)} leftSection={<IconFolder size={16} stroke={1.7} />}>
        {t('settings.file.pick')}
      </DesignButton>
    </div>
    {failed && <div role="alert" className="mt-3 flex items-center gap-3 text-body-sm text-oxlyc-danger">
      {t(prefs ? 'settings.file.writeFailed' : 'settings.file.readFailed')}
      <DesignButton variant="default" disabled={pending} onClick={reload}>{t('common.reload')}</DesignButton>
    </div>}
  </section>
}
