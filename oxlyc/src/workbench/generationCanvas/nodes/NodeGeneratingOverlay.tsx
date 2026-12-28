// 生成中遮罩的节点级接线（从 BaseGenerationNode 拆出，760>739 体积门倒逼 · R9）。
// 只有 ComfyUI 任务支持预览与取消。普通图片和视频生成可使用设置中的工作点阵。
import React from 'react'
import { GeneratingOverlay } from './render/CardCommon'
import { getGenerationNodeExecutionKind } from '../model/generationNodeKinds'
import { useComfyuiPreviewStore } from '../store/comfyuiPreviewStore'
import { requestComfyuiCancel } from '../runner/comfyuiTaskControl'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'

export function NodeGeneratingOverlay({ node }: { node: GenerationCanvasNode }): React.JSX.Element {
  const downloading = node.progress?.phase === 'downloading' ? node.progress : null
  const comfyLive =
    node.progress?.phase === 'comfyui-node' || node.progress?.phase === 'comfyui-queued'
      ? node.progress
      : null
  const taskId = comfyLive?.taskId || node.runs?.[0]?.taskId
  const previewUrl = useComfyuiPreviewStore((state) => taskId ? state.byTask[taskId] : undefined)
  const handleCancel = React.useCallback(() => requestComfyuiCancel(node), [node])
  if (downloading) return <GeneratingOverlay message={downloading.message} download />
  const execution = getGenerationNodeExecutionKind(node.kind)
  const phase = node.progress?.phase
  const mediaWork = (execution === 'image' || execution === 'video') && phase !== 'clipboard-import'
  // The local depth-video pipeline seeds a constant 5 at submission, not a measured percentage.
  const measured = comfyLive || (mediaWork && phase !== 'depth-video')
  return (
    <GeneratingOverlay
      mediaWork={mediaWork}
      waiting={node.status === 'queued' || phase === 'queued' || phase === 'comfyui-queued'}
      percent={measured ? node.progress?.percent : undefined}
      message={node.progress?.message}
      previewUrl={comfyLive ? previewUrl : undefined}
      onCancel={comfyLive ? handleCancel : undefined}
    />
  )
}
