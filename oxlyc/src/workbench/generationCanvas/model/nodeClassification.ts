export type NodeVisualTag = 'character' | 'scene' | 'prop'
export type NodeAudioTag = 'music' | 'voice' | 'sound'

export const NODE_VISUAL_TAGS: readonly NodeVisualTag[] = ['character', 'scene', 'prop']
export const NODE_AUDIO_TAGS: readonly NodeAudioTag[] = ['music', 'voice', 'sound']

export const NODE_VISUAL_TAG_TARGET_CATEGORY: Record<NodeVisualTag, 'cast' | 'scene' | 'prop'> = {
  character: 'cast',
  scene: 'scene',
  prop: 'prop',
}

const CATEGORY_DEFAULT_VISUAL_TAG: Readonly<Record<string, NodeVisualTag>> = {
  cast: 'character',
  scene: 'scene',
  prop: 'prop',
}

/** 分类画布只提供默认值；已有手动标签（包括手动清除）永远优先。 */
export function withCategoryDefaultVisualTag(
  meta: Record<string, unknown> | undefined,
  categoryId: string | undefined,
): Record<string, unknown> | undefined {
  const tag = categoryId ? CATEGORY_DEFAULT_VISUAL_TAG[categoryId] : undefined
  if (!tag || meta?.visualTagSource === 'manual' || typeof meta?.visualTag === 'string') {
    return meta ? { ...meta } : undefined
  }
  return { ...(meta || {}), visualTag: tag, visualTagSource: 'category-default' }
}
