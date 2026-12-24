// Runtime results travel through both the live canvas and the saved delivery journal.
import type { GenerationNodeResult } from '../shared/generationResult'
import type { CanvasSnapshot } from './canvasGraph'
import type { GenerationDeliveryRecord } from './generationDeliveries'

/** 生成意图（粗粒度）→ 默认 ProfileKind。调用方也可显式传 kind 覆盖。 */
export type GenerateIntent = 'image' | 'video' | 'text' | 'audio'

export type TaskResultLike = {
  id?: string
  kind?: string
  status?: string
  error?: string | null
  // 字段宽容：runtime.TaskResult 的可空字段（string | null）也吃，避免传输边界处理 null
  assets?: Array<{
    type?: string
    url?: string
    thumbnailUrl?: string | null
    providerUrl?: string | null
    assetId?: string | null
    text?: string | null
    downloadStatus?: 'failed'
    downloadError?: string
    width?: number
    height?: number
  }>
  raw?: unknown
}

/** runTask 的形状（注入式，便于单测构造请求体而不真打 vendor）。 */
export type RunTaskFn = (payload: { vendor: string; request: unknown }) => Promise<TaskResultLike>

/** fetchTaskResult 的形状（注入式）。异步 vendor（modelscope 图 / 视频）返 queued，需轮询到终态。 */
export type FetchTaskResultFn = (payload: {
  taskId: string; vendor: string; taskKind: string; prompt: string; modelKey: string
  projectId: string; nodeId?: string; sceneName?: string; nodeTitle?: string; deferAssetLocalization?: boolean; shotBlocking4kDelivery?: true
}) => Promise<{ vendor?: string; result: TaskResultLike }>

/**
 * 文本生成的文本落在 result.raw（textTaskRunner 返回 assets:[] + raw=provider 响应，真机实测）。
 * best-effort 从常见位置抽干净文本：裸字符串 / {text} / OpenAI {choices[0].message.content} / {content}。
 */
export function extractTextFromRaw(raw: unknown): string {
  if (typeof raw === 'string') return raw
  if (raw && typeof raw === 'object') {
    const record = raw as Record<string, unknown>
    if (typeof record.text === 'string') return record.text
    if (typeof record.content === 'string') return record.content
    const choices = record.choices as Array<{ message?: { content?: unknown } }> | undefined
    const content = choices?.[0]?.message?.content
    if (typeof content === 'string') return content
  }
  return ''
}

/** 把目标节点的 status（可带 error）改写进快照（其余节点/边原样）。供生成各阶段的实时态用。 */
export function setNodeStatusInSnapshot(snapshot: CanvasSnapshot, nodeId: string, status: string, error?: string): CanvasSnapshot {
  return {
    ...snapshot,
    nodes: snapshot.nodes.map((node) => {
      if (node.id !== nodeId) return node
      const runs = Array.isArray(node.runs) ? node.runs as Array<Record<string, unknown>> : []
      const owned = runs[0]?.id === node.meta?.capabilityGenerationId
      const now = Date.now(), active = status === 'queued' || status === 'running'
      const progress = active && owned ? { runId: runs[0].id, phase: status === 'queued' ? 'preparing' : 'generating',
        message: status === 'queued' ? '正在准备生成' : `正在生成 · ${node.meta?.modelKey || ''}`, updatedAt: now } : undefined
      return { ...node, status, error: error || undefined, progress,
        ...(owned ? { runs: [{ ...runs[0], status, error: error || undefined, progress, updatedAt: now,
          ...(!active ? { completedAt: now } : {}) }, ...runs.slice(1)] } : {}) }
    }),
  }
}

/** 把生成结果落回目标节点（success/error 态 + result 对象）。形状与 renderer GenerationNodeResult 对齐。 */
export function writeResultToSnapshot(snapshot: CanvasSnapshot, nodeId: string, result: TaskResultLike, intent: GenerateIntent): CanvasSnapshot {
  const primary = (result.assets || [])[0]
  const text = intent === 'text' ? extractTextFromRaw(result.raw) : (typeof primary?.text === 'string' ? primary.text : '')
  const hasOutput = Boolean(primary || text)
  return {
    ...snapshot,
    nodes: snapshot.nodes.map((item) =>
      item.id === nodeId
        ? {
            ...item,
            status: result.status === 'succeeded' ? 'success' : result.status === 'failed' ? 'error' : (typeof item.status === 'string' ? item.status : 'idle'),
            error: result.status === 'failed' ? result.error || '生成失败，服务未返回具体原因' : undefined,
            ...(hasOutput
              ? {
                  result: {
                    id: result.id || `result-${nodeId}`,
                    type: intent === 'video' ? 'video' : intent === 'audio' ? 'audio' : intent === 'text' ? 'text' : 'image',
                    ...(primary?.url ? { url: primary.url } : {}),
                    ...(primary?.thumbnailUrl ? { thumbnailUrl: primary.thumbnailUrl } : {}),
                    ...(primary?.providerUrl ? { providerUrl: primary.providerUrl } : {}),
                    ...(text ? { text } : {}),
                    ...(primary?.assetId ? { assetId: primary.assetId } : {}),
                    createdAt: Date.now(),
                  },
                }
              : {}),
          }
        : item,
    ),
  }
}

export function generationResults(result: TaskResultLike, delivery: GenerationDeliveryRecord, prompt: string, intent: GenerateIntent, params?: Record<string, unknown>): GenerationNodeResult[] {
  const assets = result.assets || []
  const text = intent === 'text' ? extractTextFromRaw(result.raw) : ''
  const entries = assets.length ? assets : text ? [{ type: 'text', text }] : []
  return entries.filter(asset => asset.url || asset.text).map((asset, index) => ({
    id: `${delivery.id}-${index + 1}`,
    type: (['image', 'video', 'audio', 'text', 'model3d'].includes(asset.type || '') ? asset.type : intent) as GenerationNodeResult['type'],
    ...(asset.url ? { url: asset.url } : {}), ...(asset.thumbnailUrl ? { thumbnailUrl: asset.thumbnailUrl } : {}),
    ...(asset.providerUrl ? { providerUrl: asset.providerUrl } : {}), ...(asset.assetId ? { assetId: asset.assetId } : {}),
    ...(asset.width && asset.height ? {width:asset.width,height:asset.height} : {}),
    ...(asset.text ? { text: asset.text } : {}), ...(asset.downloadStatus ? { downloadStatus: asset.downloadStatus, downloadError: asset.downloadError } : {}),
    model: delivery.modelKey, taskId: result.id, createdAt: delivery.createdAt,
    ...(delivery.shotBlockingCue && intent==='image' && {shotBlockingCue:delivery.shotBlockingCue}),
    provenance: { provider: delivery.vendor, modelKey: delivery.modelKey, prompt, ...(params ? { params } : {}), timestamp: delivery.createdAt },
  }))
}
