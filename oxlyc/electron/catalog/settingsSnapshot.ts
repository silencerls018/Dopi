import { readCatalog } from './catalogStore'
import type { CatalogState } from './types'
import { projectRunningHubModelAccess } from './runninghubAccess'

/** Read the catalog once. Credentials stay in main; only public metadata crosses IPC. */
export function projectSettingsSnapshot(state: CatalogState) {
  return { vendors: state.vendors, models: projectRunningHubModelAccess(state), mappings: state.mappings }
}

export function readModelSettingsSnapshot() {
  return projectSettingsSnapshot(readCatalog())
}
