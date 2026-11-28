import React from 'react'
import { getDesktopBridge } from '../../desktop/bridge'
import { notifyModelOptionsRefresh } from '../../config/modelCatalogCache'
import { modelEnabledKey, type ModelEnabledChange } from '../../../electron/catalog/modelEnabledChanges'
import { ModelEnabledQueue } from './modelEnabledQueue'
import type { ChipModel } from './ModelChipGroups'

export function useModelEnabledChanges(models: ChipModel[], setModels: React.Dispatch<React.SetStateAction<ChipModel[]>>, onError: (error: unknown) => void) {
  const [overrides, setOverrides] = React.useState<Map<string, ModelEnabledChange>>(() => new Map())
  const callbacks = React.useRef({ setModels, onError }); callbacks.current = { setModels, onError }
  const mounted = React.useRef(true)
  const [queue] = React.useState(() => new ModelEnabledQueue({
    save: changes => {
      const action = getDesktopBridge()?.modelCatalog.setModelsEnabledAsync
      if (!action) return Promise.reject(new Error('请完整重启软件，以启用模型批量选择。'))
      return action(changes)
    },
    changed: value => { if (mounted.current) setOverrides(value) },
    saved: changes => {
      const byKey = new Map(changes.map(change => [modelEnabledKey(change), change.enabled]))
      if (mounted.current) callbacks.current.setModels(rows => rows.map(row => {
        const enabled = byKey.get(modelEnabledKey(row))
        return enabled === undefined || enabled === row.enabled ? row : { ...row, enabled }
      }))
      notifyModelOptionsRefresh('all')
      window.dispatchEvent(new CustomEvent('oxlyc-model-catalog-changed'))
    },
    failed: error => callbacks.current.onError(error),
  }))
  React.useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false; void queue.flush() }
  }, [queue])
  const setEnabled = React.useCallback((rows: ChipModel[], enabled: boolean) => {
    queue.enqueue(rows.filter(row => row.enabled !== enabled).map(({ vendorKey, modelKey }) => ({ vendorKey, modelKey, enabled })))
  }, [queue])
  const displayed = React.useMemo(() => overrides.size ? models.map(row => {
    const change = overrides.get(modelEnabledKey(row))
    return change && change.enabled !== row.enabled ? { ...row, enabled: change.enabled } : row
  }) : models, [models, overrides])
  return { models: displayed, setEnabled }
}
