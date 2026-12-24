import { matchesShotModelVendor, shotModelFilterFromMessage, type ShotModelPickerSpec, type ShotModelVendorFilter } from '../../../../electron/shared/shotModelPicker'
import React from 'react'
import { isCatalogVendorConnected, MODEL_REFRESH_EVENT } from '../../../config/modelCatalogCache'
import { listWorkbenchModelCatalogModels, listWorkbenchModelCatalogVendors } from '../../api/modelCatalogApi'
import type { ShotModelIdentity } from '../../../../electron/shared/shotBlockingModelChoice'

export type ImageModel = ShotModelIdentity & { label: string; vendorName?: string; imageTaskKinds: readonly string[] }
type CatalogModel = {
  vendorKey: string
  modelKey: string
  labelZh: string
  enabled: boolean
  imageTaskKinds?: readonly string[]
}
type CatalogVendor = { key: string; name: string; enabled: boolean; authType?: string; hasApiKey?: boolean }
export function shotComposerModelOptions(
  models: readonly CatalogModel[],
  vendors: readonly CatalogVendor[],
): ImageModel[] {
  const byVendor = new Map(vendors.filter(isCatalogVendorConnected).map((v) => [v.key, v.name?.trim() || v.key]))
  const candidates = models.flatMap((m) => {
    const brand = byVendor.get(m.vendorKey)
    if (!m.enabled || !brand || !m.imageTaskKinds?.some((k) => k === 'text_to_image' || k === 'image_edit')) return []
    return [
      {
        vendor: m.vendorKey,
        vendorName: brand,
        modelKey: m.modelKey,
        label: brand + ' · ' + (m.labelZh || m.modelKey),
        imageTaskKinds: m.imageTaskKinds,
      },
    ]
  })
  const counts = new Map<string, number>()
  for (const row of candidates) counts.set(row.label, (counts.get(row.label) ?? 0) + 1)
  return candidates.map((row) =>
    counts.get(row.label)! > 1 ? { ...row, label: row.label + '（' + row.vendor + '/' + row.modelKey + '）' } : row,
  )
}
export const shotModelId = (model?: ShotModelIdentity) => (model ? JSON.stringify([model.vendor, model.modelKey]) : '')

export async function listShotModelOptions() {
  const [models, vendors] = await Promise.all([
    listWorkbenchModelCatalogModels({ kind: 'image', enabled: true, includeImageTaskKinds: true }),
    listWorkbenchModelCatalogVendors(),
  ])
  return shotComposerModelOptions(models, vendors)
}

export function useShotModelCatalog<T>(load: () => Promise<T>, active = true) {
  const [catalog, setCatalog] = React.useState<T>()
  const [error, setError] = React.useState(false)
  const [revision, refresh] = React.useReducer((value) => value + 1, 0)
  React.useEffect(() => {
    let disposed = false
    setError(false)
    setCatalog(undefined)
    if (!active) return
    void load().then(
      (result) => {
        if (!disposed) setCatalog(result)
      },
      () => {
        if (!disposed) setError(true)
      },
    )
    return () => {
      disposed = true
    }
  }, [active, load, revision])
  React.useEffect(() => {
    if (!active) return
    window.addEventListener(MODEL_REFRESH_EVENT, refresh)
    window.addEventListener('focus', refresh)
    return () => {
      window.removeEventListener(MODEL_REFRESH_EVENT, refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [active])
  return { catalog, setCatalog, error, refresh }
}

// Ranran and the conversation show the same question. Keep their selectors
// and the live model catalog together, including while changing surfaces.
export function useShotBlockingControls(scope?: string) {
  const { catalog, error, refresh } = useShotModelCatalog(listShotModelOptions, !!scope)
  const [state, setState] = React.useState({ scope, search: '', vendor: '', selection: '' })
  if (state.scope !== scope) setState({ scope, search: '', vendor: '', selection: '' })
  return { catalog, error, refresh, state, setState }
}

export function shotQuestionCatalog(models: ImageModel[], spec: ShotModelPickerSpec, before: string[], after: string[]) {
  let filter: ShotModelVendorFilter = {}
  for (const text of before) filter = shotModelFilterFromMessage(text, models, filter)
  if (spec.includeVendors || spec.excludeVendors) filter = spec
  for (const text of after) filter = shotModelFilterFromMessage(text, models, filter)
  const capability = spec.phase === 'initial' ? 'text_to_image' : 'image_edit'
  return models.filter(model => model.imageTaskKinds.includes(capability) && matchesShotModelVendor(model.vendor, filter))
}
