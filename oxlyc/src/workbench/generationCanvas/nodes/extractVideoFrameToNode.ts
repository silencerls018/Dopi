// 「从视频抽首/尾帧 → 落独立图片节点」整动作（不碰 UI，浮条调用它）。
// 复用 M-A 的抽帧 IPC（window.oxlycDesktop.video.extractFrame，which:'first'|'last'）——纯基建，
// 抽出的是真实图片 URL（oxlyc-local://），建一个**已带结果**的图片节点，用户可直接拿去当任何参考/首尾帧。
// 失败一律人话 toast、不冒充（resolver/IPC 已封死"视频/封面当首帧"）。
import { getNodeSize } from '../model/generationNodeKinds'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { captureGenerationOrigin } from '../runner/generationOwner'
import { getDesktopBridge } from '../../../desktop/bridge'
import { toast } from '../../../ui/toast'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import type { AssetRef } from '../../assets/assetTypes'
import i18n from '../../../i18n'

type FrameSource = {
  videoUrl: string
  title: string
  categoryId?: string
  position?: { x: number; y: number }
}

async function extractVideoFrameSourceToNode(
  source: FrameSource,
  which: 'first' | 'last' | number,
): Promise<GenerationCanvasNode | null> {
  const { videoUrl } = source
  if (!videoUrl) return null
  const label = typeof which === 'number'
    ? i18n.t('generationCommon.node.extractFrame.current')
    : i18n.t(`generationCommon.node.extractFrame.${which}`)

  const { projectId, sceneName } = captureGenerationOrigin(source.title)
  const assetName = which === 'last' ? i18n.t('generationCommon.node.extractFrame.blockingTitle') : undefined
  if (!projectId) {
    toast(i18n.t('generationCommon.node.extractFrame.missingProject'), 'error')
    return null
  }
  const extractFrame = getDesktopBridge()?.video?.extractFrame
  if (!extractFrame) {
    toast(i18n.t('generationCommon.node.extractFrame.desktopOnly'), 'error')
    return null
  }

  let url: string
  try {
    const result = await extractFrame({ videoUrl, which, projectId, ...(assetName ? { assetName, sceneName } : {}) })
    url = result?.url || ''
  } catch (error) {
    toast(
      i18n.t('generationCommon.node.extractFrame.failed', {
        frame: label,
        message: error instanceof Error ? error.message : String(error),
      }),
      'error',
    )
    return null
  }
  if (!url) {
    toast(i18n.t('generationCommon.node.extractFrame.empty', { frame: label }), 'error')
    return null
  }

  const store = useGenerationCanvasStore.getState()
  const created = store.addNode({
    kind: 'image',
    title: assetName || i18n.t('generationCommon.node.extractFrame.nodeTitle', {
      title: (source.title || i18n.t('generationCommon.node.extractFrame.defaultVideoTitle')).trim(),
      frame: label,
    }),
    ...(source.position ? { position: source.position } : {}),
    categoryId: source.categoryId,
  })
  const createdAt = Date.now()
  const frameId = typeof which === 'number' ? `at-${which.toFixed(3)}` : which
  store.updateNode(created.id, { result: { id: `frame-${frameId}-${createdAt}`, type: 'image', url, createdAt } })
  store.selectNode(created.id)
  if (typeof which === 'number') toast(i18n.t('generationCommon.node.extractFrame.currentAdded'), 'success')
  return created
}

export async function extractVideoFrameToNode(
  node: GenerationCanvasNode,
  which: 'first' | 'last' | number,
): Promise<GenerationCanvasNode | null> {
  const videoUrl = node.result?.url
  if (node.result?.type !== 'video' || !videoUrl) return null
  const size = getNodeSize(node)
  return extractVideoFrameSourceToNode({
    videoUrl,
    title: node.title,
    position: {
      x: node.position.x + size.width + 64,
      y: node.position.y + (which === 'last' ? size.height / 2 + 24 : 0),
    },
    categoryId: node.categoryId,
  }, which)
}

/** Asset-browser entry point for the same “capture current frame” action. */
export async function extractVideoFrameAssetToNode(
  asset: AssetRef,
  which: 'first' | 'last' | number,
): Promise<GenerationCanvasNode | null> {
  if (asset.kind !== 'video' || !asset.renderUrl) return null
  const sourceNodeId = !asset.otherCanvas && asset.origin.source === 'canvas' ? asset.origin.nodeId : null
  const sourceNode = sourceNodeId
    ? useGenerationCanvasStore.getState().nodes.find((node) => node.id === sourceNodeId)
    : null
  const size = sourceNode ? getNodeSize(sourceNode) : null
  return extractVideoFrameSourceToNode({
    videoUrl: asset.renderUrl,
    title: asset.name,
    ...(sourceNode && size ? {
      categoryId: sourceNode.categoryId,
      position: { x: sourceNode.position.x + size.width + 64, y: sourceNode.position.y },
    } : {}),
  }, which)
}
