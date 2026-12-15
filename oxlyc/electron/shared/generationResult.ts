import type { ShotBlockingCue } from './shotBlockingDraft'

export type GenerationResultType = 'image' | 'video' | 'text' | 'audio' | 'model3d'

export type GenerationNodeTaskKind = 'text' | 'image' | 'video' | 'audio' | 'model3d' | 'workflow' | 'asset' | 'unknown'

/**
 * Phase E Task E11 — Complete provenance record for a generated asset.
 *
 * Recorded at generation time so a user can: (a) see WHY a node looks
 * the way it does (full prompt + params), (b) re-run with the same exact
 * configuration months later to reproduce, (c) compare V1 vs V2 of the
 * same shot. All fields optional for backward compatibility with legacy
 * v0.4.0 results that don't have provenance.
 */
export type GenerationProvenance = {
  provider?: string
  modelKey?: string
  modelVersion?: string
  prompt?: string
  negativePrompt?: string
  seed?: number
  params?: Record<string, unknown>
  vendorRequestId?: string
  timestamp: number
  agentRunId?: string
}

export type GenerationNodeResult = {
  id: string
  type: GenerationResultType
  url?: string
  thumbnailUrl?: string
  /** 原始 CDN URL（https://...）。url 是本地 oxlyc-local://，providerUrl 是 vendor 返回的公网地址。 */
  providerUrl?: string
  /** 厂商已出片，但复制到项目资产目录失败。重试必须只下载，不能再次调用生成模型。 */
  downloadStatus?: 'failed'
  downloadError?: string
  text?: string
  model?: string
  durationSeconds?: number
  width?: number
  height?: number
  taskId?: string
  taskKind?: GenerationNodeTaskKind
  assetId?: string
  assetName?: string
  assetRefId?: string
  raw?: unknown
  createdAt: number
  /** Phase E E11: Complete provenance for reproducibility. */
  provenance?: GenerationProvenance
  /** Stage directions captured with the request that produced this exact drawing. */
  shotBlockingCue?: ShotBlockingCue
  /**
   * 同一次任务返回的其余候选结果。仅作为 runner → store 的瞬态批次载体；
   * store 会把它们展开进 node.history，并从持久化的主结果中移除此字段。
   */
  batchResults?: GenerationNodeResult[]
}
