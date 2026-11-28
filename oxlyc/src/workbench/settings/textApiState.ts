import React from 'react'
import { getDesktopBridge } from '../../desktop/bridge'
import type { TextApiRef, TextApiSelection } from '../../../electron/catalog/textApiSelectionContract'
import { migrateTextApiPreferences } from '../ai/textApiPreferenceMigration'
import { readWindowUrlParam } from '../windowUrlParam'

export const textApiId = (ref: TextApiRef | null | undefined): string => ref ? JSON.stringify([ref.vendorKey, ref.modelKey]) : ''

export function useTextApis() {
  const [data, setData] = React.useState<TextApiSelection | null>(null)
  const [error, setError] = React.useState('')
  const request = React.useRef(0)
  const invalidate = React.useCallback(() => { ++request.current }, [])
  const refresh = React.useCallback(async () => {
    const id = ++request.current
    try {
      const read = getDesktopBridge()?.roleProfiles?.textApis
      if (!read) return
      await migrateTextApiPreferences(readWindowUrlParam('projectId') || '')
      const next = await read()
      if (id === request.current) { setData(next); setError('') }
    } catch (caught) {
      if (id === request.current) setError(caught instanceof Error ? caught.message : String(caught))
    }
  }, [])
  React.useEffect(() => {
    const reload = () => { void refresh() }
    reload()
    window.addEventListener('oxlyc-model-catalog-changed', reload)
    window.addEventListener('focus', reload)
    return () => {
      invalidate()
      window.removeEventListener('oxlyc-model-catalog-changed', reload)
      window.removeEventListener('focus', reload)
    }
  }, [refresh, invalidate])
  return { data, error, refresh }
}
