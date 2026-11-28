import { getDesktopBridge } from '../../../desktop/bridge'
import type { GenerationNodeResult } from '../model/generationCanvasTypes'
import { captureGenerationOrigin, generationRunTarget, type GenerationOrigin } from './generationOwner'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { narrateProgress } from '../../observability/narrate'
import { findCollapsedImageBatchUrl } from './imageBatchIdentityRecovery'

// 「厂商临时 URL 绝不落进 result.url」的结构闸 + 存量抢救，共用的领域逻辑。
//
// 根因：主进程 localizeTaskAsset 只在 projectId 有值时把厂商产物下载成本地 oxlyc-local 资产；
// projectId 缺失的时序窗口（runtime.ts / taskResultQuery.ts 的三处 else 分支）会把厂商返回的
// 临时 CDN 直链原样当成品返回 → 被 addNodeResult 写进项目文件 → 隔天/过段时间 CDN 过期 →
// 播放时 4xx/超时 → 纯灰壳（症状「生成的视频过段时间打开播不了」）。
//
// 修在渲染层做「最后一道防线」而非只靠主进程：渲染层此刻拿的是「当前打开的项目」这一确切、
// 同步可读的 projectId，比主进程那条受启动时序影响的 projectId 更可靠。主进程有值时已本地化
// （result.url 已是 oxlyc-local → 这里判定为非 http → 立即原样返回，零开销 no-op），只有主进程
// 漏了才真正补一次。这是同一职责的两道防线，不是并行版：职责单一——result.url 必须落地。
export function isRemoteHttpUrl(url: string | undefined | null): boolean {
  return typeof url === 'string' && /^https?:\/\//i.test(url.trim())
}

function collectRemoteMediaUrls(value: unknown, output: Set<string>): void {
  if (typeof value === 'string') {
    for (const match of value.matchAll(/https?:\/\/[^\s"'`)}]+\.(?:png|jpe?g|webp|gif|avif|mp4|webm|mov|m4v)(?:\?[^\s"'`)}]*)?/gi)) {
      output.add(match[0])
    }
    return
  }
  if (Array.isArray(value)) {
    value.forEach((item) => collectRemoteMediaUrls(item, output))
    return
  }
  if (value && typeof value === 'object') Object.values(value).forEach((item) => collectRemoteMediaUrls(item, output))
}

/** Only repair a proven identity/type mismatch; an unknown extension is not corruption. */
export function findCorrectMediaUrl(result: GenerationNodeResult): string | null {
  if (result.type === 'image') return findCollapsedImageBatchUrl(result)
  const current = String(result.url || '')
  // The legacy video defect selected a reference image. .bin, extensionless,
  // signed URLs and other valid media must never be replaced based on suffix alone.
  if (result.type !== 'video' || !/\.(?:png|jpe?g|webp|gif|avif)(?:[?#]|$)/i.test(current)) return null
  const expected = /\.(?:mp4|webm|mov|m4v)(?:[?#]|$)/i
  const candidates = new Set<string>()
  collectRemoteMediaUrls(result.raw, candidates)
  const videos = [...candidates].filter((url) => expected.test(url))
  return videos.length === 1 ? videos[0] : null
}

/**
 * 确保一个生成结果的 url 落到本地。已是 oxlyc-local / 无 url → 原样返回（no-op）。
 * http(s) → 用 projectId 下载落盘，成功换成本地 url 并把原 CDN 留进 providerUrl；
 * 失败（URL 已过期 / 网络 / 无桌面环境）→ 保持原样，绝不阻断生成或加载（播放守卫会诚实报错）。
 */
export async function localizeRemoteResultUrl(
  result: GenerationNodeResult,
  projectId: string,
  nodeId: string,
  origin?: Pick<GenerationOrigin, 'sceneName' | 'nodeTitle'>,
): Promise<GenerationNodeResult> {
  if (result.batchResults?.length) {
    const { batchResults, ...primary } = result
    const localized = await localizeRemoteResultUrl(primary, projectId, nodeId, origin)
    const localizedBatch: GenerationNodeResult[] = []
    // The primary may already be local while the remaining paid outputs are still remote.
    // Keep order and per-image failures; never turn a download failure into a new generation.
    for (const candidate of batchResults) {
      localizedBatch.push(await localizeRemoteResultUrl(candidate, projectId, nodeId, origin))
    }
    return { ...localized, batchResults: localizedBatch }
  }
  if (!isRemoteHttpUrl(result.url)) return result
  const trimmedProjectId = String(projectId || '').trim()
  if (!trimmedProjectId) return result // 无项目可落（headless/首启窗口）→ 交给调用方，不硬塞
  const importRemoteUrl = getDesktopBridge()?.assets?.importRemoteUrl
  if (!importRemoteUrl) return result
  const remoteUrl = String(result.url)
  try {
    const asset = await importRemoteUrl({
      projectId: trimmedProjectId,
      url: remoteUrl,
      kind: 'generated',
      ownerNodeId: nodeId,
      sceneName: origin?.sceneName,
      ...(origin?.nodeTitle ? { nodeTitle: origin.nodeTitle } : {}),
      ...(result.assetName ? { preferredFileName: result.assetName } : {}),
    })
    const localUrl = typeof asset?.data?.url === 'string' ? asset.data.url.trim() : ''
    if (!localUrl || localUrl === remoteUrl) return result
    const { downloadStatus: _downloadStatus, downloadError: _downloadError, ...downloadedResult } = result
    return {
      ...downloadedResult,
      url: localUrl,
      // 原始 CDN 留进 providerUrl（若尚无）：vendor 侧可直用、留作诊断，但绝不再当播放主源。
      providerUrl: result.providerUrl || remoteUrl,
      ...(asset.id ? { assetId: asset.id } : {}),
    }
  } catch (error) {
    // 厂商生成已成功，这里只标记「下载失败」。保留远端地址，供按钮原地重试下载；
    // 绝不把异常冒泡到 generationRunController，否则它会把整轮当作生成失败并允许再次下单。
    return {
      ...result,
      providerUrl: result.providerUrl || remoteUrl,
      downloadStatus: 'failed',
      downloadError: error instanceof Error && error.message ? error.message : String(error || 'download failed'),
    }
  }
}

const remoteLocalizationRetries = new Map<string, Promise<boolean>>()

async function performRemoteResultLocalizationRetry(nodeId: string, origin: GenerationOrigin): Promise<boolean> {
  const store = useGenerationCanvasStore.getState()
  const node = store.nodes.find((candidate) => candidate.id === nodeId)
  const result = node?.result
  if (!node || !result || result.downloadStatus !== 'failed') return false
  const remoteUrl = isRemoteHttpUrl(result.providerUrl) ? result.providerUrl : result.url
  if (!isRemoteHttpUrl(remoteUrl)) return false

  store.updateNode(nodeId, {
    status: 'running',
    error: undefined,
    progress: {
      phase: 'downloading',
      message: narrateProgress('downloading'),
      updatedAt: Date.now(),
    },
  })
  const target = generationRunTarget(origin, nodeId, node.runs?.[0]?.id)
  const retried = await localizeRemoteResultUrl({ ...result, url: remoteUrl }, origin.projectId, nodeId, origin)
  target.finishDownload(result.id, retried)
  return retried.downloadStatus !== 'failed'
}

/** 节点下载失败后的唯一重试入口：只重新导入已有 providerUrl，不运行生成器；同节点严格单飞。 */
export function retryRemoteResultLocalization(nodeId: string): Promise<boolean> {
  const node = useGenerationCanvasStore.getState().nodes.find(item => item.id === nodeId)
  const origin = captureGenerationOrigin(node?.title || '')
  const key = JSON.stringify([origin.projectId, origin.canvasId, nodeId, node?.result?.id])
  const existing = remoteLocalizationRetries.get(key)
  if (existing) return existing
  const pending = performRemoteResultLocalizationRetry(nodeId, origin).finally(() => {
    if (remoteLocalizationRetries.get(key) === pending) remoteLocalizationRetries.delete(key)
  })
  remoteLocalizationRetries.set(key, pending)
  return pending
}
