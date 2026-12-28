import type { CatalogState } from './types'

export type ModelEnabledChange = { vendorKey: string; modelKey: string; enabled: boolean }
export const modelEnabledKey = (model: { vendorKey: string; modelKey: string }) => JSON.stringify([model.vendorKey, model.modelKey])

/** Validate the complete batch before changing anything; never create or reorder models. */
export function applyModelEnabledChanges(state: CatalogState, payload: unknown, updatedAt: string): ModelEnabledChange[] {
  if (!Array.isArray(payload)) throw new Error('模型选择格式无效')
  const requested = new Map<string, ModelEnabledChange>()
  for (const item of payload) {
    if (!item || typeof item.vendorKey !== 'string' || !item.vendorKey || typeof item.modelKey !== 'string' || !item.modelKey || typeof item.enabled !== 'boolean')
      throw new Error('模型选择格式无效')
    requested.set(modelEnabledKey(item), { vendorKey: item.vendorKey, modelKey: item.modelKey, enabled: item.enabled })
  }
  const models = new Map(state.models.map(model => [modelEnabledKey(model), model]))
  for (const [key, change] of requested) {
    const model = models.get(key)
    if (!model || model.kind === 'model3d') throw new Error('模型列表已变化，请刷新后重试')
    const adapter = (model.meta as { adapter?: { state?: string; activeRevision?: unknown; configuredRevision?: unknown } } | undefined)?.adapter
    if (change.enabled && adapter && !adapter.activeRevision && !adapter.configuredRevision && ['testing', 'failed'].includes(adapter.state || ''))
      throw new Error('此模型尚未完成调用适配，不能启用')
  }
  for (const [key, change] of requested) {
    const model = models.get(key)!
    if (model.enabled !== change.enabled) { model.enabled = change.enabled; model.updatedAt = updatedAt }
  }
  return [...requested.values()]
}
