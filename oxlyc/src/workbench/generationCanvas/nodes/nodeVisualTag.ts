import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { parseOxlycLocalAssetUrl, type OxlycLocalAssetTarget } from '../../../media/oxlycLocalAssetUrl'
import {
  NODE_AUDIO_TAGS,
  NODE_VISUAL_TAGS,
  type NodeAudioTag,
  type NodeVisualTag,
} from '../model/nodeClassification'

export {
  NODE_AUDIO_TAGS,
  NODE_VISUAL_TAGS,
  NODE_VISUAL_TAG_TARGET_CATEGORY,
  type NodeAudioTag,
  type NodeVisualTag,
} from '../model/nodeClassification'

export const NODE_VISUAL_TAG_COLORS: Record<NodeVisualTag, string> = {
  character: '#e99d8e',
  scene: '#dbb277',
  prop: '#88b5e6',
}

/** 标签表达内容归属，不表达媒体格式；视频与声音不参加人物/场景/道具分类。 */
export function canNodeUseVisualTag(node: Pick<GenerationCanvasNode, 'kind' | 'result' | 'history'>): boolean {
  if (node.kind === 'video' || node.kind === 'audio') return false
  if (node.result?.type === 'video' || node.result?.type === 'audio') return false
  if (node.result?.type === 'image') return true
  const mediaResults = node.history || []
  if (mediaResults.some((result) => result.type === 'image')) return true
  if (mediaResults.some((result) => result.type === 'video' || result.type === 'audio')) return false
  return node.kind === 'image' || node.kind === 'asset' || node.kind === 'character' || node.kind === 'scene'
}

export function canNodeUseAudioTag(node: Pick<GenerationCanvasNode, 'kind' | 'result' | 'history'>): boolean {
  if (node.kind === 'audio' || node.result?.type === 'audio') return true
  return (node.history || []).some((result) => result.type === 'audio')
}

export function readNodeVisualTag(node: Pick<GenerationCanvasNode, 'meta'>): NodeVisualTag | null {
  const value = node.meta?.visualTag
  return NODE_VISUAL_TAGS.includes(value as NodeVisualTag) ? (value as NodeVisualTag) : null
}

export function readNodeAudioTag(node: Pick<GenerationCanvasNode, 'meta'>): NodeAudioTag | null {
  const value = node.meta?.audioTag
  return NODE_AUDIO_TAGS.includes(value as NodeAudioTag) ? (value as NodeAudioTag) : null
}

export function withNodeVisualTag(
  meta: Record<string, unknown> | undefined,
  tag: NodeVisualTag | null,
): Record<string, unknown> {
  const next = { ...(meta || {}) }
  if (tag) next.visualTag = tag
  else delete next.visualTag
  next.visualTagSource = 'manual'
  return next
}

export function withNodeAudioTag(
  meta: Record<string, unknown> | undefined,
  tag: NodeAudioTag | null,
): Record<string, unknown> {
  const next = { ...(meta || {}) }
  if (tag) next.audioTag = tag
  else delete next.audioTag
  return next
}

export function resolveNodeLocalFile(node: Pick<GenerationCanvasNode, 'result' | 'history' | 'meta'>): OxlycLocalAssetTarget | null {
  if (node.meta?.source === 'script-file') return parseOxlycLocalAssetUrl(node.meta.scriptUrl)
  const urls = [node.result?.url, ...(node.history || []).map((result) => result.url)]
  for (const url of urls) {
    const target = parseOxlycLocalAssetUrl(url)
    if (target) return target
  }
  return null
}
