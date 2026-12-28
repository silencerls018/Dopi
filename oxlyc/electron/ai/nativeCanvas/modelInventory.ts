import type { NativeCanvasAgent, NativeCanvasModels } from '../../shared/nativeCanvas'
import { getCodexAgentStatus, invalidateCodexAccount, refreshCodexAgentModels } from '../codexAgent/service'
import { getWorkBuddyAgentStatus, invalidateWorkBuddyAccount, resolveConfiguredWorkBuddyEntry } from '../workbuddyAgent/service'
import { getOfficialCodeBuddyModelInventorySnapshot, type OfficialCodeBuddyModelInventory } from '../workbuddyAgent/officialSdk'
import { workBuddyCliEfforts } from '../workbuddyAgent/workerLaunch'
import { nativeReasoning } from './reasoning'
import { canvasContextWindow } from '../../shared/canvasContextWindow'
import { invalidateNativeAccount, nativeAccountGuard } from '../nativeAccountGuard'

// Keep the executable on the host. A second window may discover a new version
// while this turn is being prepared. Never accept a binary path from the renderer.
const catalogClients = new WeakMap<NativeCanvasModels, string>()
export const codexClientForCatalog = (catalog: NativeCanvasModels) => catalogClients.get(catalog)

// WorkBuddy's SDK often recommends high/max. Preserve the existing conservative
// canvas default for unpinned users without manufacturing an unsupported tier.
function workBuddyReasoning(model?: OfficialCodeBuddyModelInventory['models'][number]) {
  if (!model || model.supportsReasoning === false) return {}
  const levels = workBuddyCliEfforts(model.reasoning?.supportedEfforts)
  const declared = model.reasoning?.defaultEffort || model.reasoning?.effort
  const economical = ['minimal', 'low', 'medium'].filter(level => levels.includes(level))
  const preferred = declared && economical.includes(declared) ? declared : economical.at(-1) ?? levels[0]
  return nativeReasoning(levels, preferred)
}

function codexCatalog(status: Awaited<ReturnType<typeof getCodexAgentStatus>>, error?: string): NativeCanvasModels {
  const catalog: NativeCanvasModels = {
    installed: status.installed, loggedIn: status.loggedIn, message: error || status.message,
    models: !error && status.loggedIn ? (status.modelOptions || []).map(model => ({
      id: model.id, name: model.name, isDefault: model.isDefault,
      ...nativeReasoning(model.supportedReasoningEfforts?.map(level => level.reasoningEffort), model.defaultReasoningEffort),
    })) : [],
  }
  if (catalog.models.length && status.resolvedPath) catalogClients.set(catalog, status.resolvedPath)
  return catalog
}

type InventoryCache = { validUntil: number; provider?: Promise<(force: boolean) => Promise<NativeCanvasModels>>; currentLabel?: () => string | undefined }
function invalidate(agent: NativeCanvasAgent): void {
  invalidateNativeAccount(agent)
  if (agent === 'codex') invalidateCodexAccount()
  if (agent === 'workbuddy') invalidateWorkBuddyAccount()
}

/** Inventories come from each local client's actual account capabilities, never a guessed model catalog. */
export function createNativeCanvasModelInventory() {
  const caches = new WeakMap<object, InventoryCache>()
  async function read(force: boolean, agent: NativeCanvasAgent = 'codex'): Promise<NativeCanvasModels> {
    const assertCurrent = nativeAccountGuard(agent)
    const cache: InventoryCache = caches.get(assertCurrent) ?? { validUntil: 0 }
    caches.set(assertCurrent, cache)
    // Load only the selected provider. Other native clients are never probed by opening this one.
    if (agent !== 'codex' && agent !== 'workbuddy') {
      const loaders = {
        qoder: () => import('./qoderModelInventory').then(module => {
          const probe = module.createQoderCanvasModelInventory()
          cache.currentLabel = probe.currentLabel
          return probe
        }),
        gemini: () => import('./geminiModelInventory').then(module => module.createGeminiCanvasModelInventory()),
        doubao: () => import('./doubaoModelInventory').then(module => module.createDoubaoCanvasModelInventory()),
        doubaocli: () => import('./doubaoCliModelInventory').then(module => module.createDoubaoCliCanvasModelInventory()),
        trae: () => import('./traeModelInventory').then(module => module.createTraeCanvasModelInventory()),
        minimax: () => import('./minimaxModelInventory').then(module => module.createMiniMaxCanvasModelInventory()),
        traedesktop: () => import('./traeDesktopModelInventory').then(module => module.createTraeDesktopCanvasModelInventory()),
        zcode: () => import('./zcodeModelInventory').then(module => module.createZCodeCanvasModelInventory()),
      }
      const pending = cache.provider ??= loaders[agent]()
      try {
        const probe = await pending
        assertCurrent()
        const result = await probe(force)
        assertCurrent()
        return result
      } catch (error) { if (cache.provider === pending) delete cache.provider; throw error }
    }
    if (agent === 'workbuddy') {
      const snapshot = !force && Date.now() < cache.validUntil
      const status = await getWorkBuddyAgentStatus(force, {}, snapshot)
      assertCurrent()
      if (!status.loggedIn) cache.validUntil = 0
      else if (!snapshot) cache.validUntil = Date.now() + 5 * 60_000
      const options = status.modelOptions?.length ? status.modelOptions : (status.models || []).map(id => ({ id, name: id }))
      // An unavailable capability probe must not turn a valid native login into a failure.
      // Unknown capabilities stay absent; explicit requests cannot select an unverified level.
      let metadata: OfficialCodeBuddyModelInventory | undefined
      const entry = status.loggedIn ? resolveConfiguredWorkBuddyEntry() : null
      // The account probe already fetched this catalog. Reuse its exact route/login
      // cache instead of starting a second SDK worker for reasoning/default metadata.
      if (entry) { try { metadata = await getOfficialCodeBuddyModelInventorySnapshot(entry) } catch { /* Capabilities remain unknown. */ } }
      assertCurrent()
      return { installed: status.installed, loggedIn: status.loggedIn, message: status.message || status.modelWarning || '',
        models: status.loggedIn ? options.map(model => {
          const native = metadata?.models.find(value => value.id === (model.id === 'auto' ? metadata.defaultModelId : model.id))
          return { id: model.id, name: model.name, isDefault: model.id === (status.model || 'auto'),
            ...canvasContextWindow(native?.contextWindow?.supportedLengths, native?.contextWindow?.defaultLength, native?.maxInputTokens),
            ...workBuddyReasoning(native) }
        }) : [] }
    }
    // Status can carry the last catalog indefinitely. Only a model-list read
    // may renew its deadline, even when the cached account is still valid.
    if (!force && Date.now() < cache.validUntil) {
      const status = await getCodexAgentStatus({}, false, true)
      assertCurrent()
      if (!status.installed || !status.loggedIn) cache.validUntil = 0
      if (!status.installed || !status.loggedIn || status.modelOptions?.length) {
        return codexCatalog(status)
      }
    }
    const result = await refreshCodexAgentModels(force)
    assertCurrent()
    cache.validUntil = result.ok && !result.status.message ? Date.now() + 5 * 60_000 : 0
    return codexCatalog(result.status, result.ok ? undefined : result.error || '请先在账号设置中登录 Codex')
  }
  const currentLabel = (agent: NativeCanvasAgent) => caches.get(nativeAccountGuard(agent))?.currentLabel?.()
  return Object.assign(read, { invalidate, currentLabel })
}
