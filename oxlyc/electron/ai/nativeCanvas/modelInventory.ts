import type { NativeCanvasAgent, NativeCanvasModels } from '../../shared/nativeCanvas'
import { getCodexAgentStatus, refreshCodexAgentModels } from '../codexAgent/service'
import { getWorkBuddyAgentStatus, resolveConfiguredWorkBuddyEntry } from '../workbuddyAgent/service'
import { getOfficialCodeBuddyModelInventorySnapshot, type OfficialCodeBuddyModelInventory } from '../workbuddyAgent/officialSdk'
import { nativeReasoning } from './reasoning'
import { canvasContextWindow } from '../../shared/canvasContextWindow'

function codexModels(models: NonNullable<Awaited<ReturnType<typeof getCodexAgentStatus>>['modelOptions']>): NativeCanvasModels['models'] {
  return models.map(model => ({ id: model.id, name: model.name, isDefault: model.isDefault,
    ...nativeReasoning(model.supportedReasoningEfforts?.map(level => level.reasoningEffort), model.defaultReasoningEffort) }))
}

/** Inventories come from each local client's actual account capabilities, never a guessed model catalog. */
export function createNativeCanvasModelInventory(): (force: boolean, agent?: NativeCanvasAgent) => Promise<NativeCanvasModels> {
  let codexValidUntil = 0, workbuddyValidUntil = 0
  type Inventory = (force: boolean) => Promise<NativeCanvasModels>
  const extended: Partial<Record<NativeCanvasAgent, Promise<Inventory>>> = {}
  return async (force, agent = 'codex') => {
    // Load only the selected provider. Other native clients are never probed by opening this one.
    if (agent !== 'codex' && agent !== 'workbuddy') {
      const loaders = {
        qoder: () => import('./qoderModelInventory').then(module => module.createQoderCanvasModelInventory()),
        gemini: () => import('./geminiModelInventory').then(module => module.createGeminiCanvasModelInventory()),
        doubao: () => import('./doubaoModelInventory').then(module => module.createDoubaoCanvasModelInventory()),
        doubaocli: () => import('./doubaoCliModelInventory').then(module => module.createDoubaoCliCanvasModelInventory()),
        trae: () => import('./traeModelInventory').then(module => module.createTraeCanvasModelInventory()),
        minimax: () => import('./minimaxModelInventory').then(module => module.createMiniMaxCanvasModelInventory()),
        traedesktop: () => import('./traeDesktopModelInventory').then(module => module.createTraeDesktopCanvasModelInventory()),
      }
      const pending = extended[agent] ||= loaders[agent]()
      try { return await (await pending)(force) }
      catch (error) { if (extended[agent] === pending) delete extended[agent]; throw error }
    }
    if (agent === 'workbuddy') {
      const snapshot = !force && Date.now() < workbuddyValidUntil
      const status = await getWorkBuddyAgentStatus(force, {}, snapshot)
      if (!status.loggedIn) workbuddyValidUntil = 0
      else if (!snapshot) workbuddyValidUntil = Date.now() + 5 * 60_000
      const options = status.modelOptions?.length ? status.modelOptions : (status.models || []).map(id => ({ id, name: id }))
      // An unavailable capability probe must not turn a valid native login into a failure.
      // Unknown capabilities stay absent; explicit requests cannot select an unverified level.
      let metadata: OfficialCodeBuddyModelInventory | undefined
      const entry = status.loggedIn ? resolveConfiguredWorkBuddyEntry() : null
      // The account probe already fetched this catalog. Reuse its exact route/login
      // cache instead of starting a second SDK worker for reasoning/default metadata.
      if (entry) { try { metadata = await getOfficialCodeBuddyModelInventorySnapshot(entry) } catch { /* Capabilities remain unknown. */ } }
      return { installed: status.installed, loggedIn: status.loggedIn, message: status.message || status.modelWarning || '',
        models: status.loggedIn ? options.map(model => {
          const native = metadata?.models.find(value => value.id === (model.id === 'auto' ? metadata.defaultModelId : model.id))
          return { id: model.id, name: model.name, isDefault: model.id === (status.model || 'auto'),
            ...canvasContextWindow(native?.contextWindow?.supportedLengths, native?.contextWindow?.defaultLength, native?.maxInputTokens),
            ...nativeReasoning(native?.reasoning?.supportedEfforts, native?.reasoning?.defaultEffort || native?.reasoning?.effort) }
        }) : [] }
    }
    if (!force) {
      // The service invalidates snapshots when the executable or network route changes.
      const snapshot = Date.now() < codexValidUntil
      const status = await getCodexAgentStatus({}, false, snapshot)
      if (!snapshot && status.loggedIn) codexValidUntil = Date.now() + 5 * 60_000
      if (!status.installed || !status.loggedIn || status.modelOptions?.length) {
        return { installed: status.installed, loggedIn: status.loggedIn, message: status.message,
          models: status.loggedIn ? codexModels(status.modelOptions || []) : [] }
      }
    }
    const result = await refreshCodexAgentModels(force)
    codexValidUntil = result.ok ? Date.now() + 5 * 60_000 : 0
    return { installed: result.status.installed, loggedIn: result.status.loggedIn,
      message: result.ok ? result.status.message : result.error || '请先在账号设置中登录 Codex',
      models: result.ok ? codexModels(result.status.modelOptions || []) : [] }
  }
}
