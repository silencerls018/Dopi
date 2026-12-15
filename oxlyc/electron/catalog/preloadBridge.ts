import type { IpcRenderer } from 'electron'
import type { ShotModelIdentity, ShotModelPhase } from '../shared/shotBlockingModelChoice'

type SyncInvoker = <T>(channel: string, ...args: unknown[]) => T

/** Keep catalog IPC in its own domain; async reads leave the renderer responsive. */
export function createModelCatalogBridge(ipcRenderer: IpcRenderer, invokeSync: SyncInvoker) {
  return {
    settingsSnapshot: () => ipcRenderer.invoke('oxlyc:model-catalog:settings-snapshot'),
    getShotBlockingModelPreferences: () => ipcRenderer.invoke('oxlyc:model-catalog:shot-blocking-models:get'),
    setShotBlockingModelPreference: (phase:ShotModelPhase, choice:ShotModelIdentity|null) => ipcRenderer.invoke('oxlyc:model-catalog:shot-blocking-models:set', phase, choice),
    refreshRunningHubModels: () => ipcRenderer.invoke('oxlyc:model-catalog:runninghub:refresh'),
    setModelsEnabledAsync: (changes: unknown) => ipcRenderer.invoke('oxlyc:model-catalog:models:set-enabled-async', changes),
    listVendorsAsync: () => ipcRenderer.invoke('oxlyc:model-catalog:vendors:list-async'),
    listModelsAsync: (params?: unknown) => ipcRenderer.invoke('oxlyc:model-catalog:models:list-async', params),
    healthAsync: () => ipcRenderer.invoke('oxlyc:model-catalog:health-async'),
    upsertVendorApiKeyAsync: (key: string, payload: unknown) => ipcRenderer.invoke('oxlyc:model-catalog:vendor-api-key:upsert-async', key, payload),
    clearVendorApiKeyAsync: (key: string) => ipcRenderer.invoke('oxlyc:model-catalog:vendor-api-key:clear-async', key),
    listVendors: () => invokeSync("oxlyc:model-catalog:vendors:list"),
    listModels: (params?: unknown) => invokeSync("oxlyc:model-catalog:models:list", params),
    listMappings: (params?: unknown) => invokeSync("oxlyc:model-catalog:mappings:list", params),
    listMappingsAsync: (params?: unknown) => ipcRenderer.invoke("oxlyc:model-catalog:mappings:list-async", params),
    health: () => invokeSync("oxlyc:model-catalog:health"),
    upsertVendor: (payload: unknown) => invokeSync("oxlyc:model-catalog:vendor:upsert", payload),
    deleteVendor: (key: string) => invokeSync("oxlyc:model-catalog:vendor:delete", key),
    upsertVendorApiKey: (vendorKey: string, payload: unknown) =>
      ipcRenderer.invoke("oxlyc:model-catalog:vendor-api-key:upsert-async", vendorKey, payload),
    clearVendorApiKey: (vendorKey: string) => invokeSync("oxlyc:model-catalog:vendor-api-key:clear", vendorKey),
    upsertModel: (payload: unknown) => invokeSync("oxlyc:model-catalog:model:upsert", payload),
    customCallContract: () => invokeSync("oxlyc:model-catalog:custom-call:contract"),
    customCallAiInstruction: (payload: unknown) =>
      invokeSync("oxlyc:model-catalog:custom-call:ai-instruction", payload),
    customCallTestRun: (payload: unknown) => ipcRenderer.invoke("oxlyc:model-catalog:custom-call:test-run", payload),
    deleteModel: (vendorKey: string, modelKey: string) =>
      invokeSync("oxlyc:model-catalog:model:delete", vendorKey, modelKey),
    deleteModels: (targets: { vendorKey: string; modelKey: string }[]) =>
      invokeSync("oxlyc:model-catalog:models:delete", targets),
    upsertMapping: (payload: unknown) => invokeSync("oxlyc:model-catalog:mapping:upsert", payload),
    deleteMapping: (id: string) => invokeSync("oxlyc:model-catalog:mapping:delete", id),
    exportPackage: (params?: unknown) => invokeSync("oxlyc:model-catalog:export", params),
    importPackage: (payload: unknown) => ipcRenderer.invoke("oxlyc:model-catalog:import", payload),
    testMapping: (id: string, payload: unknown) => ipcRenderer.invoke("oxlyc:model-catalog:mapping:test", id, payload),
    fetchDocs: (payload: unknown) => ipcRenderer.invoke("oxlyc:model-catalog:docs:fetch", payload),
    probeComfyui: (baseUrl?: string) => ipcRenderer.invoke("oxlyc:model-catalog:comfyui:probe", baseUrl),
    analyzeComfyWorkflow: (text: string) => invokeSync("oxlyc:model-catalog:comfyui:analyze-workflow", text),
    reconcileComfyWorkflow: (text: string, vendorKey?: string) =>
      ipcRenderer.invoke("oxlyc:model-catalog:comfyui:reconcile-workflow", text, vendorKey),
    // T1：贴什么格式都吃（界面格式借 ComfyUI 前端自动转 API）。
    analyzeComfyWorkflowSmart: (text: string, vendorKey?: string) =>
      ipcRenderer.invoke("oxlyc:model-catalog:comfyui:analyze-workflow-smart", text, vendorKey),
    // T2：读用户自己 ComfyUI 里的官方模板库。
    listComfyuiTemplates: (vendorKey?: string) =>
      ipcRenderer.invoke("oxlyc:model-catalog:comfyui:templates", vendorKey),
    getComfyuiTemplateDetail: (name: string, vendorKey?: string) =>
      ipcRenderer.invoke("oxlyc:model-catalog:comfyui:template-detail", name, vendorKey),
    listComfyuiPresets: () => invokeSync("oxlyc:model-catalog:comfyui:presets"),
    importComfyWorkflow: (payload: { text: string; binding: unknown; labelZh: string; enumOptions?: unknown }) =>
      invokeSync("oxlyc:model-catalog:comfyui:import-workflow", payload),
    updateComfyWorkflow: (payload: {
      modelKey: string;
      text: string;
      binding: unknown;
      labelZh: string;
      enumOptions?: unknown;
    }) => invokeSync("oxlyc:model-catalog:comfyui:update-workflow", payload),
  }
}
