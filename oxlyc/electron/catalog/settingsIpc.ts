import { ipcMain } from 'electron'
import { readCatalog, listModelCatalogModels, listModelCatalogVendors, getModelCatalogHealth, upsertModelCatalogVendorApiKey, clearModelCatalogVendorApiKey, setModelCatalogModelsEnabled } from './catalogStore'
import { readModelSettingsSnapshot } from './settingsSnapshot'
import { syncRunningHubModels } from './runninghubModelSync'
import { getShotBlockingModelPreferences, setShotBlockingModelPreference } from '../settings/shotBlockingModelPreferences'

export function registerModelSettingsIpc(onCredentialChange: () => void | Promise<void>): void {
  const updateTextProfiles = (vendorKey: string) => {
    // A background media-account scan must never restart active Hermes BOTs.
    if (readCatalog().models.some(model => model.vendorKey === vendorKey && model.kind === 'text')) return onCredentialChange()
  }
  ipcMain.handle('oxlyc:model-catalog:settings-snapshot', readModelSettingsSnapshot)
  ipcMain.handle('oxlyc:model-catalog:shot-blocking-models:get', () => getShotBlockingModelPreferences())
  ipcMain.handle('oxlyc:model-catalog:shot-blocking-models:set', (_event, phase, choice) => setShotBlockingModelPreference(phase, choice))
  ipcMain.handle('oxlyc:model-catalog:runninghub:refresh', () => syncRunningHubModels())
  ipcMain.handle('oxlyc:model-catalog:models:set-enabled-async', (_event, changes: unknown) => setModelCatalogModelsEnabled(changes))
  ipcMain.handle('oxlyc:model-catalog:vendors:list-async', () => listModelCatalogVendors())
  ipcMain.handle('oxlyc:model-catalog:models:list-async', (_event, params: unknown) => listModelCatalogModels(params))
  ipcMain.handle('oxlyc:model-catalog:health-async', () => getModelCatalogHealth())
  ipcMain.handle('oxlyc:model-catalog:vendor-api-key:upsert-async', async (_event, key: string, payload: unknown) => {
    const result = await upsertModelCatalogVendorApiKey(key, payload)
    await updateTextProfiles(key)
    return result
  })
  ipcMain.handle('oxlyc:model-catalog:vendor-api-key:clear-async', async (_event, key: string) => {
    const result = clearModelCatalogVendorApiKey(key)
    await updateTextProfiles(key)
    return result
  })
}
