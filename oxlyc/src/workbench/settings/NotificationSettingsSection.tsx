import React from 'react'
import { useTranslation } from 'react-i18next'
import { DesignSwitch } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import type { NotificationSettings } from '../../../electron/settings/notificationSettingsContract'
import { SettingsGroup } from './SettingsGroup'
import { saveTaskCenterNotificationSettings } from '../taskCenter/taskCenterSettings'

export function NotificationSettingsSection(): React.JSX.Element {
  const { t } = useTranslation()
  const api = getDesktopBridge()?.settings?.notifications
  const [settings, setSettings] = React.useState<NotificationSettings | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState('')
  React.useEffect(() => {
    let active = true
    void api?.get().then(value => { if (active) setSettings(value) })
      .catch(() => { if (active) setError('settings.notifications.loadFailed') })
    return () => { active = false }
  }, [api])

  const update = async (patch: Partial<NotificationSettings>): Promise<void> => {
    if (!api || !settings || busy) return
    setBusy(true)
    setError('')
    try {
      setSettings(await saveTaskCenterNotificationSettings({ ...settings, ...patch }))
    } catch {
      setError('settings.notifications.saveFailed')
    } finally {
      setBusy(false)
    }
  }

  return <SettingsGroup title={t('settings.notifications.title')}>
    {(['systemNotifications', 'notificationSound'] as const).map(key => {
      const label = key === 'systemNotifications' ? 'system' : 'sound'
      return <div key={key} className="flex min-h-12 items-center justify-between gap-4 py-2">
        <div className="min-w-0">
          <div className="text-body-sm text-oxlyc-ink">{t(`settings.notifications.${label}`)}</div>
          <div className="mt-0.5 text-caption leading-relaxed text-oxlyc-ink-40">{t(`settings.notifications.${label}Hint`)}</div>
        </div>
        <DesignSwitch checked={settings?.[key] ?? false} disabled={!settings || busy}
          onChange={event => void update({ [key]: event.currentTarget.checked })}
          aria-label={t(`settings.notifications.${label}`)} />
      </div>
    })}
    {error ? <div role="alert" className="mt-2 text-caption text-oxlyc-danger">{t(error)}</div> : null}
  </SettingsGroup>
}
