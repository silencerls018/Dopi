import type { GenerationCanvasSnapshot } from '../model/generationCanvasTypes'

// 新建项目默认空画布（用户拍板 2026-06-15：删掉「剧本片段 + 关键画面」预设两卡）。
// 进画布即空 → 由 CanvasEmptyState 给「这里还没有画面 / + 新建画面」引导；
// 主链路本就是「创作区写稿 → 拆镜头 → 落画布」灌节点，预设两卡只是噪音。
export function createDefaultGenerationCanvasSnapshot(): GenerationCanvasSnapshot {
  return {
    nodes: [],
    edges: [],
    selectedNodeIds: [],
    groups: [],
  }
}
