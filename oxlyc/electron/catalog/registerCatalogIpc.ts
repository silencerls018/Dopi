import { ipcMain } from "electron";
import { registerSyncIpc } from "../syncIpc";
import {
  clearModelCatalogVendorApiKey,
  deleteModelCatalogMapping,
  deleteModelCatalogModel,
  deleteModelCatalogModels,
  deleteModelCatalogVendor,
  exportModelCatalogPackage,
  getModelCatalogHealth,
  importModelCatalogPackage,
  listModelCatalogMappings,
  listModelCatalogModels,
  listModelCatalogVendors,
  upsertModelCatalogMapping,
  upsertModelCatalogModel,
  upsertModelCatalogVendor,
} from "./catalogStore";
import { registerModelSettingsIpc } from './settingsIpc';

export function registerCatalogIpc(syncActiveRoleApiProfiles: () => Promise<void>): void {
  registerSyncIpc("oxlyc:model-catalog:vendors:list", listModelCatalogVendors);
  registerSyncIpc("oxlyc:model-catalog:models:list", listModelCatalogModels);
  registerModelSettingsIpc(syncActiveRoleApiProfiles);
  registerSyncIpc("oxlyc:model-catalog:mappings:list", listModelCatalogMappings);
  ipcMain.handle("oxlyc:model-catalog:mappings:list-async", (_event, params: unknown) => listModelCatalogMappings(params));
  registerSyncIpc("oxlyc:model-catalog:health", getModelCatalogHealth);
  registerSyncIpc("oxlyc:model-catalog:vendor:upsert", (payload: unknown) => {
    const result = upsertModelCatalogVendor(payload);
    syncActiveRoleApiProfiles();
    return result;
  });
  registerSyncIpc("oxlyc:model-catalog:vendor:delete", (vendorKey: unknown) => {
    const result = deleteModelCatalogVendor(String(vendorKey || ""));
    syncActiveRoleApiProfiles();
    return result;
  });
  registerSyncIpc("oxlyc:model-catalog:vendor-api-key:clear", (vendorKey: unknown) => {
    const result = clearModelCatalogVendorApiKey(String(vendorKey || ""));
    syncActiveRoleApiProfiles();
    return result;
  });
  registerSyncIpc("oxlyc:model-catalog:model:upsert", (payload: unknown) => {
    const result = upsertModelCatalogModel(payload);
    syncActiveRoleApiProfiles();
    return result;
  });
  registerSyncIpc("oxlyc:model-catalog:model:delete", (vendorKey: unknown, modelKey: unknown) => {
    const result = deleteModelCatalogModel(String(vendorKey || ""), String(modelKey || ""));
    syncActiveRoleApiProfiles();
    return result;
  });
  registerSyncIpc("oxlyc:model-catalog:models:delete", (payload: unknown) => {
    const result = deleteModelCatalogModels(payload as Parameters<typeof deleteModelCatalogModels>[0]);
    syncActiveRoleApiProfiles();
    return result;
  });
  registerSyncIpc("oxlyc:model-catalog:mapping:upsert", upsertModelCatalogMapping);
  registerSyncIpc("oxlyc:model-catalog:mapping:delete", deleteModelCatalogMapping);
  registerSyncIpc("oxlyc:model-catalog:export", exportModelCatalogPackage);
  ipcMain.handle("oxlyc:model-catalog:import", async (_event, payload: unknown) => {
    const result = await importModelCatalogPackage(payload);
    await syncActiveRoleApiProfiles();
    return result;
  });
}
