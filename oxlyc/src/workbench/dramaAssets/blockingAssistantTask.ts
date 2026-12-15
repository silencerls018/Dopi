import { create } from 'zustand'
import { blockingContinuityGuidance } from '../../../electron/shared/blockingLineArt'
import type { BlockingShotTarget } from '../../../electron/shared/canvasAssistantQueue'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'

export type BlockingAssistantTask = {
  projectId: string
  text: string
  shot?: BlockingShotTarget
}

export const useBlockingAssistantTask = create<{ pending: BlockingAssistantTask | null }>(() => ({ pending: null }))

export function blockingTaskVideo(nodes: readonly GenerationCanvasNode[], nodeId: string) {
  const matches = nodes.filter(node => node.id === nodeId)
  const video = matches[0]
  if (matches.length !== 1 || video.kind !== 'video' || video.meta?.projectReferenceProxy || video.meta?.classificationMirrorOf) return
  return video
}

export function canRequestShot(target: BlockingShotTarget, canvasId: string, nodes: readonly GenerationCanvasNode[]) {
  const video = blockingTaskVideo(nodes, target.nodeId)
  return target.canvasId === canvasId && !!video?.prompt?.trim() && !video.locked
}

/** The selected video is passed as turn context without changing the user's canvas selection or chat draft. */
export function prepareShotBlocking(projectId: string, canvasId: string, nodeId: string): boolean {
  const project = useProjectCanvasStore.getState()
  if (!projectId || !canvasId || !nodeId || project.projectId !== projectId || project.activeCanvasId !== canvasId) return false
  const graph = useGenerationCanvasStore.getState()
  const shot = { canvasId, nodeId }
  if (!canRequestShot(shot, canvasId, graph.nodes)) return false
  const text = '请画本镜站位图。只处理本次选中的一个视频节点，先读取它的完整提示词和剧本原文。'
    + '按逐镜站位流程绘制，已有图时结合本镜内容和已选参考调整，站位相同可复用。'
    + '需要生图时用我选定的已连接模型，如需选择请列出可用模型。'
    + '将站位图关联到本镜的「素材引用」，保留原文和其他素材。其他镜头仅供核对接戏。'
  useBlockingAssistantTask.setState({ pending: { projectId, shot, text } })
  graph.setGenerationAiCollapsed(false)
  return true
}

/** Stage a project task so users can choose any ready runtime before sending. */
export function prepareAllBlocking(projectId: string, useSelectedScript = false) {
  const canvas = useProjectCanvasStore.getState()
  const graph = useGenerationCanvasStore.getState()
  const selected = useSelectedScript && canvas.projectId === projectId ? graph.nodes.filter(n => graph.selectedNodeIds.includes(n.id) && n.kind === 'text') : []
  const source = selected.length === 1 ? '本次使用所选剧本文本节点，sourceCanvasId=' + JSON.stringify(canvas.activeCanvasId)
    + '，sourceNodeId=' + JSON.stringify(selected[0].id) + '。' : '使用本项目剧本正文。'
  const text = '请以分镜师身份为全剧补写站位图提示词。' + source
    + blockingContinuityGuidance
    + '通过 oxlyc_scene_blocking 分页 list，逐场 read 源文、色表、分镜站位规则 skill 和项目所选 writingSkill 的内容与续页。'
    + '每场写单幅 45° 斜俯拍开场 A 的全图线稿：白色或浅色纸底，场景结构和地标用灰墨线勾勒；已选实景参考只用来还原布局和比例。人物用各自固定线色勾勒轮廓与朝向，内部留白，姓名可标同色。避免全身填色、照片底图及写实渲染。本场有人物走位再单独写完成后的 B，沿用 A 的机位、场地线稿和人物线色。'
    + '每条 A/B 词先交代本场此刻的实际地点、活动、相关器材和固定地标。线色只用深蓝、浅青等自然色名指导用笔，图上只标本段的人名或职务。内部色值、ID 和坐标留给结构数据，比分、屏幕文字和技术图例不入画。'
    + '只补空白或仍标记 promptOrigin=local 且尚未出图的提示词，保留人工修改、现有图片与镜段绑定。按场 save。'
    + '本次只写词，不提交图片生成。提示词保存后用户可以在人物站位图窗口直接生图。'
  useBlockingAssistantTask.setState({ pending: { projectId, text } })
  graph.setGenerationAiCollapsed(false)
}
