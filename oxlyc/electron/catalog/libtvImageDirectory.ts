import { isJsonRecord } from '../jsonUtils'
import type { CatalogState, Model } from './types'

export function libtvConnectionEpoch(catalog: CatalogState): string | undefined {
  const session = catalog.apiKeysByVendor['libtv-live']
  return session?.enabled && session.apiKey ? session.createdAt || session.updatedAt : undefined
}

/** A completed image listing constrains shot choices without changing saved models or user enablement. */
export function filterLibtvImageDirectory(models: Model[], catalog: CatalogState): Model[] {
  const meta = catalog.vendors.find(vendor => vendor.key === 'libtv-live')?.meta
  if (!isJsonRecord(meta) || !Array.isArray(meta.libtvImageModelKeys)) return models
  const epoch = libtvConnectionEpoch(catalog)
  const visible = new Set(epoch && meta.libtvImageDirectoryEpoch === epoch ? meta.libtvImageModelKeys : [])
  return models.filter(model => model.vendorKey !== 'libtv-live' || model.kind !== 'image' || visible.has(model.modelKey))
}
