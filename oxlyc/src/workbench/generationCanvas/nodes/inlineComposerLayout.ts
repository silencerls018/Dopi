import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useCanvasComposerPreference } from '../store/canvasComposerPreference'
import { GENERATION_NODE_PLUGIN_BY_KIND } from './registry'
import { INLINE_COMPOSER_MAX_HEIGHT } from '../../../../electron/shared/canvasInsertionGeometry'

type InlineNode = Pick<GenerationCanvasNode, 'kind' | 'meta' | 'categoryId' | 'renderKind' | 'size' | 'prompt'>

export const INLINE_PROMPT_MAX_HEIGHT = 168 // Eight lines; pinned text and viewport scale together. Overflow stays scrollable.
export const INLINE_PORTRAIT_PROMPT_MAX_HEIGHT = 168
export const INLINE_COMPOSER_DEFAULT_HEIGHT = 256
export const INLINE_VIDEO_COMPOSER_DEFAULT_HEIGHT = 256
export const INLINE_COMPOSER_SIDE_OUTSET = 46 // 36px control + 10px gap; shared with the pendant CSS.
export { INLINE_COMPOSER_MAX_HEIGHT }
export const INLINE_COMPOSER_LAYOUT_VERSION = 11

export function inlineReferenceDock(node: Pick<GenerationCanvasNode, 'meta'>): 'left' | 'bottom' {
  return node.meta?.inlineReferenceDock === 'bottom' ? 'bottom' : 'left'
}

export function inlinePromptMaxHeight(size: InlineNode['size'], kind: InlineNode['kind'] = 'image'): number {
  if (kind === 'video') return INLINE_PROMPT_MAX_HEIGHT
  return size && size.height > size.width ? INLINE_PORTRAIT_PROMPT_MAX_HEIGHT : INLINE_PROMPT_MAX_HEIGHT
}

/** All image/video generators share one editor, regardless of category or card body. */
export function usesInlineNodeComposer(node: Pick<GenerationCanvasNode, 'kind' | 'meta' | 'categoryId' | 'renderKind'>): boolean {
  const plugin = GENERATION_NODE_PLUGIN_BY_KIND[node.kind]
  return 'executionKind' in plugin && (plugin.executionKind === 'image' || plugin.executionKind === 'video') &&
    node.meta?.localProcessor !== 'video-depth'
}

export function inlineComposerHeight(node: InlineNode, media = node.size): number {
  if (!usesInlineNodeComposer(node)) return 0
  const referenceDock = inlineReferenceDock(node)
  const stored = Number(node.meta?.inlineComposerHeight)
  const width = Number(node.meta?.inlineComposerWidth)
  // Prompt length and media orientation never enlarge the normal-size text box.
  const estimated = (node.kind === 'video' ? INLINE_VIDEO_COMPOSER_DEFAULT_HEIGHT : INLINE_COMPOSER_DEFAULT_HEIGHT) + (referenceDock === 'bottom' ? INLINE_COMPOSER_SIDE_OUTSET : 0)
  return node.meta?.inlineComposerReferenceDock === referenceDock && node.meta?.inlineComposerLayoutVersion === INLINE_COMPOSER_LAYOUT_VERSION && Number.isFinite(stored) && stored >= 120 && width === media?.width && node.meta?.inlineComposerMediaHeight === media?.height && node.meta?.inlineComposerPromptLength === (node.prompt || '').length
    ? Math.min(INLINE_COMPOSER_MAX_HEIGHT, stored)
    : estimated
}

/** Read-only chips never invent a default or instantiate a model editor. */
export function inlineParameterSummary(meta: Record<string, unknown>, video = true): { key: 'ratio' | 'resolution' | 'duration'; value: string }[] {
  const first = (keys: string[]) => keys.map(key => meta[key]).find(value => typeof value === 'string' && value || typeof value === 'number' && Number.isFinite(value))
  const duration = video ? first(['duration', 'durationSeconds', 'seconds']) : undefined
  const values = [first(['aspect_ratio', 'ratio', 'image_size', 'size']), first(['resolution', 'videoResolution', 'imageSize']), duration === undefined ? undefined : /\D/.test(String(duration)) ? duration : `${duration}s`]
  const keys = ['ratio', 'resolution', 'duration'] as const
  return values.flatMap((value, index) => value === undefined ? [] : [{ key: keys[index], value: String(value) }])
}

/** Floating editors are overlays, so they do not enlarge selection or layout bounds. */
export function inlineComposerFootprintHeight(node: InlineNode, media = node.size): number {
  return useCanvasComposerPreference.getState().pinned ? inlineComposerHeight(node, media) : 0
}

/** Keep off-node controls mounted near viewport edges without changing media anchors. */
export function inlineComposerSideOutset(node: InlineNode): number {
  return useCanvasComposerPreference.getState().pinned && usesInlineNodeComposer(node) ? INLINE_COMPOSER_SIDE_OUTSET : 0
}
