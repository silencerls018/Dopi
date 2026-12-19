import { requireDesktopRuntime } from '../../desktop/requireDesktopRuntime'
import { updreamCanvasTextModels } from '../../../electron/catalog/updreamCatalog'
import type {
  BillingModelKind,
  ModelCatalogModelDto,
  ModelCatalogVendorAuthType,
  ModelCatalogVendorDto as DesktopVendorDto,
} from '../../api/desktopClient'
import type { ShotModelIdentity, ShotModelPhase, ShotModelPreferences } from '../../../electron/shared/shotBlockingModelChoice'

export type { BillingModelKind, ModelCatalogModelDto, ModelCatalogVendorAuthType }

export type ModelCatalogHealthIssueCode =
  | 'catalog_empty'
  | 'vendor_disabled'
  | 'vendor_api_key_missing'
  | 'model_mapping_missing'

export type ModelCatalogHealthIssueDto = {
  code: ModelCatalogHealthIssueCode
  severity: 'error' | 'warning'
  message: string
  vendorKey?: string
  modelKey?: string
  kind?: BillingModelKind
}

export type ModelCatalogHealthDto = {
  ok: boolean
  counts: {
    vendors: number
    enabledVendors: number
    models: number
    enabledModels: number
    mappings: number
    enabledMappings: number
    enabledApiKeys: number
  }
  byKind: Array<{
    kind: BillingModelKind
    enabledModels: number
    executableModels: number
  }>
  issues: ModelCatalogHealthIssueDto[]
}

// 工作台只使用供应商的通用字段，传输协议由桌面端处理。
export type ModelCatalogVendorDto = Omit<DesktopVendorDto, 'providerKind'>

export async function getShotBlockingModelPreferences(): Promise<ShotModelPreferences> {
  const api = requireDesktopRuntime('model catalog').modelCatalog
  if (!api.getShotBlockingModelPreferences) throw new Error('请更新桌面应用以读取站位图模型选择。')
  return api.getShotBlockingModelPreferences()
}

export async function setShotBlockingModelPreference(phase:ShotModelPhase, choice:ShotModelIdentity|null): Promise<ShotModelPreferences> {
  const api = requireDesktopRuntime('model catalog').modelCatalog
  if (!api.setShotBlockingModelPreference) throw new Error('请更新桌面应用以保存站位图模型选择。')
  return api.setShotBlockingModelPreference(phase, choice)
}

export async function listWorkbenchModelCatalogVendors(): Promise<ModelCatalogVendorDto[]> {
  const api = requireDesktopRuntime('model catalog').modelCatalog
  return (api.listVendorsAsync ? await api.listVendorsAsync() : api.listVendors()) as ModelCatalogVendorDto[]
}

export async function getWorkbenchModelCatalogHealth(): Promise<ModelCatalogHealthDto> {
  const api = requireDesktopRuntime('model catalog').modelCatalog
  return (api.healthAsync ? await api.healthAsync() : api.health()) as ModelCatalogHealthDto
}

export async function listWorkbenchModelCatalogModels(params?: {
  includeImageTaskKinds?: boolean
  includeCanvasText?: boolean
  vendorKey?: string
  kind?: BillingModelKind
  enabled?: boolean
}): Promise<ModelCatalogModelDto[]> {
  const api = requireDesktopRuntime('model catalog').modelCatalog
  const rows = (api.listModelsAsync ? await api.listModelsAsync(params) : api.listModels(params)) as ModelCatalogModelDto[]
  if (!params?.includeCanvasText || (params.kind && params.kind !== 'text') || (params.vendorKey && params.vendorKey !== 'updream')) return rows
  const vendor = (await listWorkbenchModelCatalogVendors()).find(item => item.key === 'updream')
  const text = updreamCanvasTextModels(vendor).filter(row => params.enabled === undefined || row.enabled === params.enabled)
  return [...rows, ...text]
}
