import { uiText } from '../../../../electron/i18n/uiText'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { getInsertionViewport } from '../store/insertionViewport'

export const DEPTH_VIDEO_PROCESSOR = 'video-depth' as const

export type DepthVideoModelId = 'vda-small'
export type DepthVideoSettings = {
  model: DepthVideoModelId
  inputSize: number
  maxResolution: number
  targetFps: number
  precision: 'fp16'
  polarity: 'near-white' | 'near-black'
  normalization: 'global' | 'per-frame'
  preserveAudio: boolean
  colorMap: 'grayscale' | 'inferno'
}

export const DEPTH_VIDEO_DEFAULTS: DepthVideoSettings = {
  model: 'vda-small',
  inputSize: 392,
  maxResolution: 720,
  targetFps: 12,
  precision: 'fp16',
  polarity: 'near-white',
  normalization: 'global',
  preserveAudio: false,
  colorMap: 'grayscale',
}

export const DEPTH_VIDEO_MODELS = [
  { id: 'vda-small', label: 'Video Depth Anything Small', parameters: '28.4M', download: 'FP16 模型约 61 MB', license: 'Apache-2.0' },
] as const

export function isDepthVideoNode(node: Pick<GenerationCanvasNode, 'kind' | 'meta'> | null | undefined): boolean {
  return node?.kind === 'video' && node.meta?.localProcessor === DEPTH_VIDEO_PROCESSOR
}

export function readDepthVideoSettings(node: Pick<GenerationCanvasNode, 'meta'>): DepthVideoSettings {
  const raw = (node.meta?.depthVideoSettings || {}) as Partial<DepthVideoSettings>
  // Older projects may have persisted fp32. The lightweight runtime supports
  // FP16 only, so normalize legacy data instead of silently enabling FP32.
  return { ...DEPTH_VIDEO_DEFAULTS, ...raw, precision: 'fp16' }
}

export function canDeriveDepthVideo(node: GenerationCanvasNode | undefined): boolean {
  return Boolean(node?.result?.type === 'video' && node.result.url && !isDepthVideoNode(node))
}

export function createDepthVideoNode(sourceNodeId: string, position?: { x: number; y: number }): GenerationCanvasNode | null {
  const store = useGenerationCanvasStore.getState()
  const source = store.nodes.find((node) => node.id === sourceNodeId)
  if (!canDeriveDepthVideo(source)) return null
  const created = store.addNode({
    kind: 'video',
    title: uiText('depthMap'),
    position: position || {
      x: source!.position.x + (source!.size?.width || 360) + 96,
      y: source!.position.y,
    },
    categoryId: source!.categoryId,
    select: true,
    exactPosition: Boolean(position) && !getInsertionViewport(source!.categoryId),
    meta: {
      localProcessor: DEPTH_VIDEO_PROCESSOR,
      depthVideoSourceNodeId: sourceNodeId,
      depthVideoSettings: { ...DEPTH_VIDEO_DEFAULTS },
    },
  })
  store.connectNodes(sourceNodeId, created.id)
  return created
}
