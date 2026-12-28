import type { NativeCanvasModels } from '../../shared/nativeCanvas'
import { DoubaoCliLoginRequired, probeDoubaoCli, listDoubaoCliModels } from '../doubaoCli/service'
import { nativeReasoning } from './reasoning'

export function createDoubaoCliCanvasModelInventory(
  probe = probeDoubaoCli, list = listDoubaoCliModels,
): (force: boolean) => Promise<NativeCanvasModels> {
  let pending: Promise<NativeCanvasModels> | undefined
  async function read(): Promise<NativeCanvasModels> {
    const account = await probe()
    const status = { installed: account.installed, loggedIn: account.authenticated, message: account.message,
      capabilityNote: '使用官方豆包 CLI，需团队或企业订阅。支持文字与画布工具。' }
    if (!account.authenticated) return { ...status, models: [] }
    try {
      const models = (await list()).map(row => ({ id: row.id, name: row.name, isDefault: row.isDefault,
        ...nativeReasoning(row.efforts, row.defaultEffort) }))
      return { ...status, models, message: models.length ? status.message : '豆包 CLI 已登录，但未返回可用模型。请检查订阅权限后重试。' }
    } catch (error) {
      return { ...status, loggedIn: !(error instanceof DoubaoCliLoginRequired), models: [], message: error instanceof Error ? error.message : '豆包 CLI 模型列表不可用' }
    }
  }
  return () => pending ??= read().finally(() => { pending = undefined })
}
