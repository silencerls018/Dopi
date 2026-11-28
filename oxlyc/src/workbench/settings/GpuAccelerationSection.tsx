import React from 'react'
import { useTranslation } from 'react-i18next'
import { DesignSwitch } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'

type GraphicsState = {
  hardwareAccelerationEnabled: boolean
  activeHardwareAccelerationEnabled: boolean
  restartRequired: boolean
}

export function GpuAccelerationSection(): JSX.Element {
  const { t } = useTranslation()
  const api = getDesktopBridge()?.settings?.graphics
  const [state, setState] = React.useState<GraphicsState | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState(false)

  React.useEffect(() => {
    let mounted = true
    if (!api) return
    void api.get().then((value) => { if (mounted) setState(value) })
      .catch(() => { if (mounted) setError(true) })
    return () => { mounted = false }
  }, [api])

  if (!api) return <></>
  const update = async (hardwareAccelerationEnabled: boolean) => {
    if (busy) return
    setBusy(true)
    setError(false)
    try {
      setState(await api.set({ hardwareAccelerationEnabled }))
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }

  return <section className="mb-5 border-b border-oxlyc-line pb-4">
    <div className="mb-1.5 flex items-center justify-between gap-3">
      <span className="text-body-sm text-oxlyc-ink">{t('settings.general.gpuAcceleration')}</span>
      <DesignSwitch
        checked={state?.hardwareAccelerationEnabled ?? true}
        disabled={busy || !state}
        onChange={(event) => { void update(event.currentTarget.checked) }}
        aria-label={t('settings.general.gpuAcceleration')}
      />
    </div>
    <p className="text-caption leading-relaxed text-oxlyc-ink-40">{t('settings.general.gpuAccelerationHint')}</p>
    {state?.restartRequired ? <p className="mt-1.5 text-caption text-oxlyc-ink-60">{t('settings.general.gpuAccelerationRestart')}</p> : null}
    {error ? <p role="alert" className="mt-1.5 text-caption text-oxlyc-danger">{t('settings.general.gpuAccelerationError')}</p> : null}
  </section>
}
