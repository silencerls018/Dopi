import { parseDramaCardReference } from '../../../../electron/shared/drama/cardReference'
import { parsePromptSegments } from '../../assets/promptMentions'
import { archetypeForNode } from '../agent/referenceEdgeCapability'
import type { GenerationCanvasNode, GenerationNodeResult } from '../model/generationCanvasTypes'
import { canNodeUseVisualTag, NODE_VISUAL_TAG_TARGET_CATEGORY, NODE_VISUAL_TAGS, withNodeVisualTag } from '../nodes/nodeVisualTag'
import { detachedNodeRunState } from './detachedNodeRunState'

type Row = Record<string, unknown>

// Copy display and generation choices explicitly. Media inputs, jobs, library owners,
// template IDs and unknown extension state must not leak to an independent node.
const settings = new Set([
  'modelKey', 'modelAlias', 'modelVendor', 'vendor', 'modelLabel', 'archetype', 'nativeMedia',
  'videoModel', 'videoModelVendor', 'imageModel', 'imageModelVendor', 'textGenMode',
  'aspect_ratio', 'aspect_ratio_user_set', 'aspectRatio', 'ratio', 'width', 'height', 'resolution',
  'imageAspectRatio', 'videoAspectRatio', 'videoDuration', 'duration', 'durationSec', 'duration_seconds',
  'seed', 'steps', 'cfgScale', 'quality', 'count', 'n', 'generationVariantCount', 'generate_audio',
  'imageWidth', 'imageHeight', 'videoWidth', 'videoHeight', 'userResized', 'inlineComposerLayoutVersion',
  'inlineComposerWidth', 'inlineComposerHeight', 'inlineComposerMediaHeight', 'inlineComposerPromptLength',
  'inlineComposerReferenceDock', 'inlineReferenceDock', 'previewHeight',
  'audioKind', 'audioFilename', 'audio_start_seconds', 'audio_end_seconds', 'voice_id', 'music_lyrics',
  'whiteboardState', 'depthVideoSettings', 'cthink', 'imageUrl', 'fileName',
])

function copyMeta(node: GenerationCanvasNode, categoryId: string): Row {
  const source = node.meta ?? {}
  const meta = Object.fromEntries(Object.entries(source).filter(([key]) => settings.has(key)))
  const eleven = source.elevenLabs as { capability?: string; name?: string } | undefined
  if ((source.modelVendor || source.vendor) === 'elevenlabs' && eleven?.capability === 'music') {
    meta.elevenLabs = { id: source.modelKey, name: eleven.name, capability: 'music' }
    for (const key of [
      'music_length_ms', 'music_auto_length', 'music_avoid', 'music_context', 'music_seed', 'music_response', 'music_private',
      'music_bridge_ms', 'edit_direction', 'with_waveform_visual', 'with_timestamps', 'sign_with_c2pa', 'respect_sections_durations',
      'video_tags', 'add_sfx', 'separate_tracks', 'use_audio_as_reference', 'video_music_format', 'store_for_inpainting',
    ]) {
      if (['string','number','boolean'].includes(typeof source[key])) meta[key] = source[key]
    }
    if (source.music_arrangement) meta.music_arrangement = JSON.parse(JSON.stringify(source.music_arrangement))
  }
  // Model-specific scalars are declared separately from slots for media and references.
  for (const mode of archetypeForNode(node)?.modes ?? []) {
    for (const { key } of mode.params) {
      const value = source[key]
      if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'string') meta[key] = value
    }
  }
  if (node.kind === 'text' && source.source === 'script-file') {
    // Here the local document is the node's own content, not an upstream reference.
    for (const key of ['source', 'scriptFormat', 'scriptUrl', 'scriptSizeBytes']) meta[key] = source[key]
  }
  if (node.kind === 'comfyui' && source.comfyuiDraftRef) {
    // The editor clones the external draft once, then replaces this pointer with its own scope.
    const { projectId, canvasId, nodeId } = source.comfyuiDraftRef as Row
    if ([projectId, canvasId, nodeId].every(id => typeof id === 'string' && id.trim()))
      meta.comfyuiDraftRef = { projectId, canvasId, nodeId }
  }
  const tag = NODE_VISUAL_TAGS.find(item => NODE_VISUAL_TAG_TARGET_CATEGORY[item] === categoryId)
  if (canNodeUseVisualTag(node) && (tag || (node.categoryId || 'shots') !== categoryId))
    return { ...withNodeVisualTag(meta, tag ?? null), canvasVisualTagOverride: true }
  return meta
}

function copyResult(result: GenerationNodeResult) {
  const media = { ...result }
  for (const key of ['taskId', 'assetId', 'assetRefId', 'raw', 'provenance', 'shotBlockingCue', 'batchResults',
    'downloadError', 'downloadStatus'] as const) delete media[key]
  return media
}

function plainPrompt(node: GenerationCanvasNode) {
  if (!node.prompt?.includes('@[asset:')) return node.prompt
  const names = new Map<string, string>()
  for (const key of ['magicReferenceBindings', 'videoAssetBindings']) {
    const bindings = node.meta?.[key]
    if (Array.isArray(bindings)) for (const row of bindings) {
      if (typeof row?.name === 'string') names.set(row.url ?? row.imageUrl, row.name)
    }
  }
  const parts = parsePromptSegments(node.prompt, true)
  return parts.map((part, i) => {
    if (part.type === 'text') return part.value
    const name = (part.cardName || names.get(part.url) || '').replace(/^@/, '')
    const next = parts[i + 1]
    return next?.type === 'text' && next.value.trimStart().startsWith(name) ? '' : name
  }).join('')
}

// Tiptap stores a chip separately from ordinary text, hyperlinks and embedded images.
function flattenMentions(content: unknown[]): unknown[] {
  return content.flatMap(item => {
    if (!item || typeof item !== 'object') return [item]
    const child = item as Row
    if (child.type === 'assetMention') {
      const attrs = child.attrs as Row | undefined
      const name = typeof attrs?.url === 'string' ? parseDramaCardReference(attrs.url)?.name : undefined
      const text = attrs?.referenceCaption || name || attrs?.label
      return typeof text === 'string' && text ? [{ type: 'text', text }] : []
    }
    if (Array.isArray(child.content)) child.content = flattenMentions(child.content)
    return [child]
  })
}

export function independentNodeCopy(node: GenerationCanvasNode, newId: string, categoryId: string): GenerationCanvasNode {
  // A legacy preview can live only in the first result. Never resurrect a cleared or failed task.
  const preview = !node.status || node.status === 'success' ? node.history?.[0] : undefined
  const result = node.result ?? (preview?.url || preview?.thumbnailUrl || preview?.providerUrl ? preview : undefined)
  const copy: GenerationCanvasNode = {
    id: newId, categoryId, kind: node.kind, title: node.title, position: { ...node.position },
    size: node.size && { ...node.size }, prompt: plainPrompt(node), meta: structuredClone(copyMeta(node, categoryId)),
    result: result && copyResult(result), history: [], references: [], ...detachedNodeRunState({ result }),
  }
  if (node.contentJson) {
    copy.contentJson = structuredClone(node.contentJson)
    if (copy.contentJson.content) copy.contentJson.content = flattenMentions(copy.contentJson.content)
  }
  if (node.stickers) copy.stickers = structuredClone(node.stickers)
  if ((node.categoryId || 'shots') === categoryId) copy.renderKind = node.renderKind
  else if (!canNodeUseVisualTag(copy)) copy.renderKind = 'shot-frame'
  return copy
}
