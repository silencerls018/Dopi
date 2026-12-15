import type { SceneBlockingSnapshot } from './sceneBlocking'

export type BlockingGenerationSlot = 'A' | 'B'
export const missingBlockingScript = '找不到这一场的剧本正文，请导入剧本，或在本场填写绘图提示词。'
export type BlockingDraftPreview = { revision: number; movement?: string; roleIds?: string[]; colors?: Record<string, string> } & Partial<
  Record<BlockingGenerationSlot, { prompt: string; description: string }>
>
export const blockingReferencePlaceholder = 'oxlyc-local://asset/blocking-reference/opening.png'
export type BlockingModelInput = {
  kind: 'text_to_image' | 'image_edit'
  extras: Record<string, unknown>
  width?: number
  height?: number
  steps?: number
  cfgScale?: number
  seed?: number
}
export type BlockingModelInputs = Partial<Record<BlockingGenerationSlot, BlockingModelInput>>
export type BlockingGenerationRequest = {
  projectId: string
  sceneId: string
  vendor: string
  modelKey: string
  grantId: string
  modelInputs?: BlockingModelInputs
  slots?: BlockingGenerationSlot[]
  replace?: { slot: BlockingGenerationSlot; mediaKey: string; draft?: { revision: number; prompt: string; description: string; colors?: Record<string, string> } }
}
export type BlockingGenerationJob = {
  projectId: string
  sceneId: string
  status: 'queued' | 'preparing' | 'running' | 'complete' | 'failed' | 'recoverable'
  slot?: BlockingGenerationSlot
  error?: string
}
export type BlockingGenerationBridge = {
  prepare(q: { projectId: string; sceneId: string; canvasId?: string }): Promise<SceneBlockingSnapshot>
  previewLocalDraft?(q: { projectId: string; sceneId: string }): Promise<BlockingDraftPreview>
  start(q: BlockingGenerationRequest): Promise<BlockingGenerationJob>
  recover(q: { projectId: string; sceneId: string }): Promise<BlockingGenerationJob>
  list(q: { projectId: string }): Promise<BlockingGenerationJob[]>
  onChanged(callback: (job: BlockingGenerationJob) => void): () => void
}
export function blockingGenerationNodeId(sceneId: string, slot: BlockingGenerationSlot) {
  return 'blocking:' + sceneId + ':' + slot
}
