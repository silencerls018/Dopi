import React from 'react'
import { useTranslation } from 'react-i18next'
import { getDesktopBridge } from '../../desktop/bridge'
import { notifyModelOptionsRefresh } from '../../config/modelCatalogCache'
import type { RunningHubSyncResult } from '../../../electron/catalog/runninghubSchema'

export function useRunningHubModelRefresh(onChanged: () => void) {
  const { t } = useTranslation()
  const [busy, setBusy] = React.useState(false)
  const [message, setMessage] = React.useState('')
  const [summary, setSummary] = React.useState<RunningHubSyncResult | null>(null)
  const [failed, setFailed] = React.useState(false)
  const active = React.useRef(false), mounted = React.useRef(true)
  React.useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const refresh = React.useCallback(async () => {
    if (active.current) return
    const action = getDesktopBridge()?.modelCatalog.refreshRunningHubModels
    if (!action) { setFailed(true); setMessage(t('settings.ai.load.restart')); return }
    active.current = true
    setBusy(true); setMessage(''); setSummary(null); setFailed(false)
    try {
      const result = await action()
      notifyModelOptionsRefresh('all')
      onChanged()
      if (!result.ok) throw new Error(result.message)
      if (mounted.current) setSummary(result)
    } catch (error) {
      if (mounted.current) { setFailed(true); setMessage(error instanceof Error ? error.message : String(error)) }
    } finally {
      active.current = false
      if (mounted.current) setBusy(false)
    }
  }, [onChanged, t])
  return { refresh, busy, message: summary ? t('onboardingProviders.vendorCard.refreshResult', summary) : message, failed }
}
