import {
  getWorkbenchModelCatalogHealth,
  listWorkbenchModelCatalogModels,
  listWorkbenchModelCatalogVendors,
  type ModelCatalogHealthDto,
} from '../workbench/api/modelCatalogApi'
import type { ModelOption, NodeKind } from './models'
import {
  normalizeModelId,
  trimModelIdentifier,
  resolveExecutableImageModelFromOptions,
  type ResolvedExecutableImageModel,
} from './modelOptionResolvers'
import { toCatalogModelOptions } from './modelOptionMappers'
import { resolveCatalogKind } from './modelCatalogStatus'

export const MODEL_REFRESH_EVENT = 'oxlyc-models-refresh'

type RefreshDetail = 'openai' | 'anthropic' | 'all' | undefined

const catalogOptionsCache = new Map<string, ModelOption[]>()
const optionListeners = new Set<() => void>()
export function subscribeModelOptions(listener: () => void): () => void {
  optionListeners.add(listener)
  return () => { optionListeners.delete(listener) }
}
/** Stable array identity for lightweight, read-only node presentations. */
export function readCachedModelOptions(kind?: NodeKind): ModelOption[] | undefined {
  return catalogOptionsCache.get(resolveCatalogKind(kind))
}
const catalogPromiseCache = new Map<string, Promise<ModelOption[]>>()
let catalogRevision = 0
let catalogHealthCache: ModelCatalogHealthDto | null = null
let catalogHealthPromise: Promise<ModelCatalogHealthDto> | null = null
let enabledVendorKeysCache: Set<string> | null = null
let enabledVendorKeysPromise: Promise<Set<string>> | null = null
let vendorNamesCache: Map<string, string> | null = null

const HIDDEN_IMAGE_MODEL_ID_RE = /^(gemini-.*-image(?:-(?:landscape|portrait))?|imagen-.*-(?:landscape|portrait))$/i
// 这几家虽声明 authType:none，但实际仍需要用户凭证：即梦是 CLI 登录态，火山语音是
// APP_ID:ACCESS_KEY，6home 是 cookie 会话（未登录时模型不该出现）。它们必须像 bearer 渠道一样
// 以 hasApiKey（即连接哨兵/凭证）为准。
const AUTH_NONE_REQUIRES_CONNECTION = new Set(['dreamina', 'volcengine-speech', 'sixhome'])

export function isCatalogVendorConnected(vendor: {
  key?: string
  enabled?: boolean
  authType?: string
  hasApiKey?: boolean
}): boolean {
  if (!vendor.enabled) return false
  const key = String(vendor.key || '').trim().toLowerCase()
  if (AUTH_NONE_REQUIRES_CONNECTION.has(key)) return Boolean(vendor.hasApiKey)
  return vendor.authType === 'none' || Boolean(vendor.hasApiKey)
}

export function filterHiddenOptionsByKind(options: ModelOption[], kind?: NodeKind): ModelOption[] {
  if (kind !== 'image' && kind !== 'imageEdit') return options
  return options.filter((opt) => {
    const normalizedValue = normalizeModelId(opt.value)
    if (!HIDDEN_IMAGE_MODEL_ID_RE.test(normalizedValue)) return true
    const normalizedAlias = normalizeModelId(trimModelIdentifier(opt.modelAlias))
    return Boolean(normalizedAlias && normalizedAlias !== normalizedValue)
  })
}

function invalidateAvailableCache() {
  // Account capability refreshes can overlap older catalog reads. Those reads
  // may finish for their caller, but must not repopulate the new cache.
  catalogRevision++
  catalogOptionsCache.clear()
  catalogPromiseCache.clear()
  catalogHealthCache = null
  catalogHealthPromise = null
  enabledVendorKeysCache = null
  enabledVendorKeysPromise = null
  vendorNamesCache = null
  optionListeners.forEach(listener => listener())
}

export async function getCatalogHealth(): Promise<ModelCatalogHealthDto> {
  if (catalogHealthCache) return catalogHealthCache
  if (!catalogHealthPromise) {
    const revision = catalogRevision
    catalogHealthPromise = (async () => {
      try {
        const health = await getWorkbenchModelCatalogHealth()
        if (revision === catalogRevision) catalogHealthCache = health
        return health
      } finally {
        if (revision === catalogRevision) catalogHealthPromise = null
      }
    })()
  }
  return catalogHealthPromise
}

export function notifyModelOptionsRefresh(detail?: RefreshDetail) {
  invalidateAvailableCache()
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent<RefreshDetail>(MODEL_REFRESH_EVENT, { detail }))
  }
}

async function getEnabledVendorKeys(): Promise<Set<string>> {
  if (enabledVendorKeysCache) return enabledVendorKeysCache
  if (!enabledVendorKeysPromise) {
    const revision = catalogRevision
    enabledVendorKeysPromise = (async () => {
      try {
        const vendors = await listWorkbenchModelCatalogVendors()
        // 「可见」= 启用 **且** 现在能用（有 API key，或免鉴权）。只看 enabled 会把断开的供应商
        // （拔了 key 但 vendor.enabled 仍 true）的模型留在下拉，让用户误选到没钥匙的家 → 运行时报
        // `API key missing`。可用性必须由 hasApiKey 派生（根因修复 2026-06-08）。
        const enabled = new Set(
          (Array.isArray(vendors) ? vendors : [])
            .filter(isCatalogVendorConnected)
            .map((v) => String(v?.key || '').trim().toLowerCase())
            .filter(Boolean),
        )
        // 顺手缓存 key→显示名（节点下拉标注厂商用；自定义中转 key 是 baseUrl 派生串不宜直显）。
        const names = new Map<string, string>()
        for (const v of Array.isArray(vendors) ? vendors : []) {
          const key = String(v?.key || '').trim().toLowerCase()
          const name = String(v?.name || '').trim()
          if (key && name) names.set(key, name)
        }
        if (revision === catalogRevision) {
          vendorNamesCache = names
          enabledVendorKeysCache = enabled
        }
        return enabled
      } finally {
        if (revision === catalogRevision) enabledVendorKeysPromise = null
      }
    })()
  }
  return enabledVendorKeysPromise
}

async function getCatalogModelOptions(kind?: NodeKind): Promise<ModelOption[]> {
  const catalogKind = resolveCatalogKind(kind)
  const cacheKey = catalogKind
  const cached = catalogOptionsCache.get(cacheKey)
  if (cached) return cached
  const inflight = catalogPromiseCache.get(cacheKey)
  if (inflight) return inflight
  const revision = catalogRevision
  const promise = (async () => {
    try {
      const rows = await listWorkbenchModelCatalogModels({ kind: catalogKind, enabled: true })
      const enabledVendorKeys = await getEnabledVendorKeys()
      const filteredRows = (Array.isArray(rows) ? rows : []).filter((row) => {
        const vendorKey = String(row?.vendorKey || '').trim().toLowerCase()
        if (!vendorKey) return false
        return enabledVendorKeys.has(vendorKey)
      })
      const normalized = toCatalogModelOptions(filteredRows)
      // 回填厂商显示名（getEnabledVendorKeys 已顺手缓存 key→name）。
      const names = vendorNamesCache
      const withVendorName = names
        ? normalized.map((opt) => {
            const name = opt.vendor ? names.get(opt.vendor.toLowerCase()) : undefined
            return name ? { ...opt, vendorName: name } : opt
          })
        : normalized
      if (revision === catalogRevision) {
        catalogOptionsCache.set(cacheKey, withVendorName)
        optionListeners.forEach(listener => listener())
      }
      return withVendorName
    } finally {
      if (revision === catalogRevision) catalogPromiseCache.delete(cacheKey)
    }
  })()
  catalogPromiseCache.set(cacheKey, promise)
  return promise
}

export async function preloadModelOptions(kind?: NodeKind): Promise<ModelOption[]> {
  const catalogOptions = await getCatalogModelOptions(kind)
  return filterHiddenOptionsByKind(catalogOptions, kind)
}

/** Read the existing cache without starting I/O when a node panel mounts. */
export function readModelOptionsSnapshot(kind?: NodeKind): { options: ModelOption[] | undefined; health: ModelCatalogHealthDto | null } {
  const options = catalogOptionsCache.get(resolveCatalogKind(kind))
  return { options: options === undefined ? undefined : filterHiddenOptionsByKind(options, kind), health: catalogHealthCache }
}

export async function resolveExecutableImageModel(params: {
  kind: 'image' | 'imageEdit'
  value: string | null | undefined
  vendor?: string | null | undefined
}): Promise<ResolvedExecutableImageModel> {
  const options = await preloadModelOptions(params.kind)
  return resolveExecutableImageModelFromOptions(options, params)
}
