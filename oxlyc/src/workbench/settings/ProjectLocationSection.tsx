import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconFolderOpen, IconFolders, IconRefresh, IconPencil } from '@tabler/icons-react'
import { DesignButton } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import type {
  DesktopProjectLocation,
  DesktopProjectLocationError,
  DesktopProjectLocationResult,
} from '../../desktop/settingsBridge'
import { toast } from '../../ui/toast'

const ERROR_KEY: Record<DesktopProjectLocationError, string> = {
  'not-directory': 'settings.file.projectLocationErrorNotDirectory',
  'not-writable': 'settings.file.projectLocationErrorNotWritable',
  'open-failed': 'settings.file.projectLocationErrorOpenFailed',
  'managed-by-environment': 'settings.file.projectLocationManaged',
}

export function ProjectLocationSection(): React.JSX.Element {
  const { t } = useTranslation()
  const [location, setLocation] = React.useState<DesktopProjectLocation | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [busy, setBusy] = React.useState(false)

  React.useEffect(() => {
    let active = true
    const api = getDesktopBridge()?.settings?.projectLocation
    if (!api) {
      setLoading(false)
      return () => { active = false }
    }
    void api.get()
      .then((result) => {
        if (active && result.ok) setLocation(result.location)
      })
      .catch(() => {
        if (active) toast(t('settings.file.projectLocationErrorUnknown'), 'error')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [t])

  const run = async (action: () => Promise<DesktopProjectLocationResult>): Promise<void> => {
    setBusy(true)
    try {
      const result = await action()
      if (result.ok) {
        if (!result.canceled) setLocation(result.location)
      } else {
        toast(t(ERROR_KEY[result.error]), 'error')
      }
    } catch {
      toast(t('settings.file.projectLocationErrorUnknown'), 'error')
    } finally {
      setBusy(false)
    }
  }

  const api = getDesktopBridge()?.settings?.projectLocation
  const managed = location?.source === 'environment'
  const unavailable = loading || busy || !api

  return (
    <section className="settings-file" data-settings-project-location aria-busy={loading || busy}>
      <h2 className="settings-file__label"><IconFolders size={18} stroke={1.7} aria-hidden="true" />{t('settings.file.projectLocation')}</h2>
      <p className="settings-file__hint">
        {managed ? t('settings.file.projectLocationManaged') : t('settings.file.projectLocationHint')}
      </p>
      <div className="settings-file__row">
        <div className="settings-file__path" data-project-location-path title={location?.path || undefined}>
          {location?.path || (loading ? t('settings.file.projectLocationLoading') : t('settings.file.projectLocationUnavailable'))}
        </div>
        <DesignButton
          type="button"
          variant="filled"
          disabled={unavailable || managed}
          leftSection={<IconPencil size={16} stroke={1.7} aria-hidden="true" />}
          onClick={() => { if (api) void run(api.pick) }}
        >
          {t('settings.file.projectLocationChange')}
        </DesignButton>
        <DesignButton
          type="button"
          variant="default"
          disabled={unavailable || !location}
          leftSection={<IconFolderOpen size={16} stroke={1.7} aria-hidden="true" />}
          onClick={() => { if (api) void run(api.reveal) }}
        >
          {t('settings.file.projectLocationReveal')}
        </DesignButton>
        {location?.source === 'custom' ? (
          <DesignButton
            type="button"
            variant="subtle"
            disabled={unavailable}
            leftSection={<IconRefresh size={16} stroke={1.7} aria-hidden="true" />}
            onClick={() => { if (api) void run(api.reset) }}
          >
            {t('settings.file.projectLocationReset')}
          </DesignButton>
        ) : null}
      </div>
    </section>
  )
}
