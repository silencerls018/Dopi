// 画布持久化/分类的纯守卫与小工具。从 generationCanvasStore.ts 抽出。
import type { CategoryId } from '../model/generationCanvasTypes'

export type CanvasMutationOptions = {
  persist?: boolean
  emit?: boolean
  /** Runtime metadata/defaults join the preceding gesture instead of adding a user undo step. */
  undo?: boolean
}

export function shouldPersistCanvasMutation(options?: CanvasMutationOptions): boolean {
  return options?.persist !== false
}

export function shouldEmitCanvasMutation(options?: CanvasMutationOptions): boolean {
  return options?.emit !== false
}

// Custom categories may use any non-empty ID.
export function isCategoryId(value: unknown): value is CategoryId {
  return typeof value === 'string' && value.trim().length > 0
}

export function bumpPersistRevision(state: { persistRevision: number }): void {
  state.persistRevision += 1
}
