import type { NativeCanvasModels } from '../../shared/nativeCanvas'
import { probeDoubaoCli, listDoubaoCliModels } from '../doubaoCli/service'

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
        ...(row.efforts.length && { reasoningEfforts: row.efforts }), ...(row.defaultEffort && { defaultReasoningEffort: row.defaultEffort }) }))
      return { ...status, models }
    } catch (error) {
      return { ...status, models: [], message: error instanceof Error ? error.message : '豆包 CLI 模型列表不可用' }
    }
  }
  return () => pending ??= read().finally(() => { pending = undefined })
}
