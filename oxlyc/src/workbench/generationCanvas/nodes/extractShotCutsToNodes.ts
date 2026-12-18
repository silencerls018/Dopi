// 「把选中的切镜落成画布节点」整动作（不碰 UI，面板调用它）。
//
// 复用 extractVideoFrame 那条现成 IPC（which 传秒数——它本来就吃 'first'|'last'|number），
// 逐个抽成真图片节点，最后**自动编成一组**（用户 2026-08-02 拍板）：拆出来的一场戏立刻能整组运行、
// 也能一根线连到组上一次喂参考（见 model/groupInputLinks.ts）。
//
// 抽帧是逐个 ffmpeg，几十张会花点时间 → 串行 + 逐个报进度，别一次并发几十个进程把机器打满。
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { canvasDraftAnchor, layoutCanvasDrafts } from '../store/layoutCanvasDrafts'
import { captureGenerationOrigin, isOriginActive } from '../runner/generationOwner'
import { getDesktopBridge } from '../../../desktop/bridge'
import { toast } from '../../../ui/toast'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { formatShotTimestamp } from './shotCutSelection'
import { mediaResultRatio } from './aspectRatio'
import i18n from '../../../i18n'

export type ExtractShotCutsProgress = { done: number; total: number }

export async function extractShotCutsToNodes(params: {
  node: GenerationCanvasNode
  seconds: readonly number[]
  onProgress?: (progress: ExtractShotCutsProgress) => void
}): Promise<{ created: number; failed: number }> {
  const { node, seconds, onProgress } = params
  const videoUrl = node.result?.url
  if (node.result?.type !== 'video' || !videoUrl || !seconds.length) return { created: 0, failed: 0 }

  const origin = captureGenerationOrigin(node.title)
  const { projectId } = origin
  if (!projectId) {
    toast(i18n.t('generationCommon.node.extractFrame.missingProject'), 'error')
    return { created: 0, failed: 0 }
  }
  const extractFrame = getDesktopBridge()?.video?.extractFrame
  if (!extractFrame) {
    toast(i18n.t('generationCommon.node.extractFrame.desktopOnly'), 'error')
    return { created: 0, failed: 0 }
  }

  const frames: Array<{ at: number; url: string }> = []
  let failed = 0
  for (let i = 0; i < seconds.length; i += 1) {
    if (!isOriginActive(origin)) break
    const at = seconds[i] as number
    onProgress?.({ done: i, total: seconds.length })
    let url: string
    try {
      const result = await extractFrame({ videoUrl, which: at, projectId })
      url = result?.url || ''
    } catch {
      // 单帧失败不该毁掉整批：记数，最后一条 toast 说清「几张没成」。
      failed += 1
      continue
    }
    if (!url) { failed += 1; continue }
    frames.push({ at, url })
  }
  onProgress?.({ done: seconds.length, total: seconds.length })

  // Wait for successful frames so failed extractions leave no holes. Use the
  // current graph in case the user moved the video or inserted other nodes.
  const state = useGenerationCanvasStore.getState()
  const source = state.nodes.find(item => item.id === node.id)
  if (!isOriginActive(origin) || !source || source.result?.url !== videoUrl) return { created: 0, failed }
  const sourceTitle = (source.title || i18n.t('generationCommon.node.extractFrame.defaultVideoTitle')).trim()
  const ratio = mediaResultRatio(source)
  const drafts = frames.map(({ at, url }) => {
    const createdAt = Date.now()
    return {
      kind: 'image' as const, categoryId: source.categoryId,
      ...(ratio ? { meta: { imageAspectRatio: ratio } } : {}),
      title: i18n.t('generationCommon.node.shotCuts.nodeTitle', { title: sourceTitle, time: formatShotTimestamp(at) }),
      result: { id: `shotcut-${Math.round(at * 1000)}-${createdAt}`, type: 'image' as const, url, createdAt },
    }
  })
  const positions = layoutCanvasDrafts(drafts, state.nodes, { anchor: canvasDraftAnchor(source), groups: state.groups })
  const createdIds = drafts.map(({ result, ...input }, index) => {
    const created = state.addNode({ ...input, position: positions[index], exactPosition: true, select: false })
    state.updateNode(created.id, { result })
    return created.id
  })

  if (createdIds.length) {
    // 自动成一组：拆出来的一整场戏立刻能整组运行 / 一根线喂满（拍板 2026-08-02）。
    const latest = useGenerationCanvasStore.getState()
    const group = latest.createGroup(source.categoryId || 'shots', i18n.t('generationCommon.node.shotCuts.groupName', { title: sourceTitle }))
    if (group) {
      for (const id of createdIds) useGenerationCanvasStore.getState().moveNodeToGroup(id, group.id)
    }
    useGenerationCanvasStore.getState().selectNodes(createdIds)
  }

  if (failed > 0) {
    toast(i18n.t('generationCommon.node.shotCuts.someFailed', { failed, created: createdIds.length }), 'error')
  }
  return { created: createdIds.length, failed }
}
