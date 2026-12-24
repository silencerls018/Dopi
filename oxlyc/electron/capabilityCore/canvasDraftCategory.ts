import { CanvasOperationRejected } from '../shared/canvasOperationRejected'
import type { CanvasSnapshot } from './canvasGraph'

type Params = Record<string, unknown>

/** One turn, one originating canvas. Never follow later UI navigation or reuse
 * a previous successful switch if the new destination was rejected. */
export class CanvasDraftCategory {
  private pending = false
  private destination?: string | null

  async switch(params: Params, invoke: () => Promise<unknown>) {
    if (this.pending) throw new Error('正在切换分类，请等本次切换完成。')
    this.destination = null
    this.pending = true
    try {
      const result = await invoke()
      if (!result || typeof result !== 'object' || !('ok' in result) || result.ok !== true ||
        !('canvasId' in result) || result.canvasId !== params.expectedCanvasId ||
        !('activeCategoryId' in result) || typeof params.categoryId !== 'string' || !params.categoryId ||
        result.activeCategoryId !== params.categoryId)
        throw new Error('未确认切换到目标画布和分类。请重新读取分类列表。')
      this.destination = params.categoryId
      return result
    } finally {
      this.pending = false
    }
  }

  /** Capture before async reads. Recheck at commit so a new switch cannot
   * redirect a pending batch to a different destination. */
  capture(params: Params) {
    const id = this.destination
    if (id === null) throw new CanvasOperationRejected('请先完成目标分类切换，再创建节点。', 'target_out_of_scope')
    if (id && Array.isArray(params.nodes) && params.nodes.some(n => n?.categoryId !== undefined && n.categoryId !== id))
      throw new CanvasOperationRejected('指定的分类与本轮已切换的分类不同，请先切换到目标分类。', 'target_out_of_scope')
    return (snapshot: CanvasSnapshot) => {
      if (id !== this.destination) throw new CanvasOperationRejected('建节点期间分类已更改，请核对目标分类。', 'target_out_of_scope')
      if (!id) return snapshot
      if (!snapshot.capabilityVisibleCategoryIds?.includes(id))
        throw new CanvasOperationRejected('目标分类已隐藏、已移除或不可用。请重新读取分类列表。', 'target_out_of_scope')
      return { ...snapshot, capabilityCategoryId: id }
    }
  }
}
