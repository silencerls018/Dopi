import { encodeMention } from '../../assets/promptMentions'
import { ASSET_REFERENCE_TAG_SOURCE } from '../../../shared/assetReferenceName'
import type { GenerationCanvasEdge, GenerationCanvasNode } from './generationCanvasTypes'
import { resultUrl } from '../runner/referenceUrl'
import { CREW_COMPACT_PARTS, CREW_FRAME_GLOBAL_HEADINGS, CREW_WORLD_START } from '../../../../electron/shared/crewPromptPresentation'

type DirectorReferenceBinding = { tag: string; assetId: string; url?: string }

function bindingsOf(node: GenerationCanvasNode, field = 'directorReferenceBindings'): DirectorReferenceBinding[] {
  const bindings = node.meta?.[field]
  if (!Array.isArray(bindings)) return []
  return bindings.flatMap((value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return []
    const record = value as Record<string, unknown>
    const tag = typeof record.tag === 'string' ? record.tag : ''
    const assetId = typeof record.assetId === 'string' ? record.assetId : ''
    const url = typeof record.url === 'string' ? record.url : ''
    return tag && assetId ? [{ tag, assetId, ...(url ? { url } : {}) }] : []
  })
}

export function directorAssetId(node: GenerationCanvasNode): string {
  return typeof node.meta?.assetId === 'string' && node.meta.assetId.trim() ? node.meta.assetId.trim() : node.id
}

/** A recorded identity survives edits to either the display title or the delivery tag. */
export function directorReferenceSource(target: GenerationCanvasNode, tag: string, nodes: readonly GenerationCanvasNode[], field = 'directorReferenceBindings') {
  const pinned = bindingsOf(target, field).find(binding => binding.tag === tag)
  const matches = nodes.filter(source => {
    if (source.id === target.id || !(source.kind === 'image' || source.kind === 'character' || source.kind === 'scene' || source.result?.type === 'image')) return false
    if (pinned) return directorAssetId(source) === pinned.assetId
    return source.meta?.referenceTag === tag || '@' + source.title.trim() === tag
  })
  return { source: matches.length === 1 ? matches[0] : undefined, pinned }
}

/**
 * Upgrade director-owned logical @tags into the same persisted asset mentions
 * used by a manual @ selection. A tag is materialized only when the exact
 * canvas asset is connected and has a usable image URL.
 */
export function materializeDirectorReferenceMentions(
  target: GenerationCanvasNode,
  nodes: readonly GenerationCanvasNode[],
  edges: readonly GenerationCanvasEdge[],
): { prompt: string; bindings: DirectorReferenceBinding[] } {
  if (target.kind === 'video' && Array.isArray(target.meta?.crewReferenceRequests)) {
    // Program deliveries use stable asset IDs, never mutable display titles.
    let prompt = target.prompt || ''
    if (target.meta.crewSuperseded || target.locked || target.result || (target.status && target.status !== 'idle') || target.history?.length || target.runs?.length
      || (typeof target.meta.crewSourcePrompt === 'string' && target.meta.crewSourcePrompt !== prompt)) return { prompt, bindings: bindingsOf(target) }
    const namedHeading = '2. ' + CREW_FRAME_GLOBAL_HEADINGS[1] + '\n\n'
    const compact = prompt.startsWith(CREW_COMPACT_PARTS[0] + '\n')
    const v2 = compact || prompt.includes(namedHeading)
    const heading = compact ? CREW_COMPACT_PARTS[1] + '\n' : v2 ? namedHeading : '当前有效参考素材 / ACTIVE REFERENCES\n\n'
    const begin = prompt.indexOf(heading)
    if (begin < 0) return { prompt, bindings: bindingsOf(target) }
    const at = begin + heading.length
    const boundaries = compact ? ['\n- 声音规则：'] : v2 ? ['\n\n3. ' + CREW_WORLD_START, '\n\n3. 现场气氛与环境活动'] : ['\n\n环境氛围与空间层次 / Atmosphere & Spatial Layers']
    const offsets = boundaries.map(marker => prompt.indexOf(marker, at)).filter(index => index >= 0)
    if (!offsets.length) return { prompt, bindings: bindingsOf(target) }
    const end = Math.min(...offsets)
    let section = prompt.slice(at, end)
    const lines = section.split('\n')
    for (const raw of target.meta.crewReferenceRequests as unknown[]) {
      if (!raw || typeof raw !== 'object') continue
      const ref = raw as { assetId?: string; name?: string; unresolvedLine?: string; category?: string; description?: string; referenceIndex?: number }
      if (!ref.assetId || !ref.description || !Number.isInteger(ref.referenceIndex)) continue
      const candidates = nodes.filter(n => n.kind === 'image' && n.meta?.assetId === ref.assetId)
      const source = candidates.length === 1 ? candidates[0] : undefined
      if (!source || !edges.some(e => e.source === source.id && e.target === target.id)) continue
      const url = resultUrl(source.result)
      const category = { scene: '场景', character: '人物', prop: '道具' }[String(ref.category)]
      const index = ref.referenceIndex!
      // Only replace the original unresolved line. Never rewrite edited references or prior image versions.
      if (v2 && url && ref.name && ref.unresolvedLine?.startsWith(compact ? `- @${ref.name}：` : `- @${ref.name} ${ref.name}：`)) {
        // A description can contain newlines. Match the complete original entry,
        // not its presumed physical line number, and never rewrite an edited entry.
        const entry = ref.unresolvedLine, offset = section.indexOf(entry)
        if (offset >= 0 && section.indexOf(entry, offset + entry.length) < 0
          && (offset === 0 || section[offset - 1] === '\n')
          && (offset + entry.length === section.length || section[offset + entry.length] === '\n')) {
          section = section.slice(0, offset) + `- ${encodeMention(url)}${compact ? ` ${ref.name}` : ''}${entry.slice(`- @${ref.name}`.length)}` + section.slice(offset + entry.length)
        }
      } else if (!v2 && url && category && lines[index] === `- ${category}（文字设定）：${ref.description}`) lines[index] = `- ${encodeMention(url)}：${ref.description}`
    }
    prompt = prompt.slice(0, at) + (v2 ? section : lines.join('\n')) + prompt.slice(end)
    return { prompt, bindings: bindingsOf(target) }
  }
  if (target.kind !== 'video' || !Array.isArray(target.meta?.directorReferenceTags)) {
    return { prompt: target.prompt || '', bindings: bindingsOf(target) }
  }
  const tags = (target.meta.directorReferenceTags as unknown[])
    .filter((tag): tag is string => typeof tag === 'string' && tag.startsWith('@'))
  const bindings: DirectorReferenceBinding[] = []
  const replacements = new Map<string, string>()
  for (const tag of tags) {
    const { source, pinned } = directorReferenceSource(target, tag, nodes)
    if (!source || !edges.some((edge) => edge.source === source.id && edge.target === target.id)) {
      if (pinned) bindings.push(pinned)
      continue
    }
    const url = resultUrl(source.result) || resultUrl(source.history?.[0])
    if (url) {
      const marker = encodeMention(url)
      if (pinned?.url && pinned.url !== url) replacements.set(encodeMention(pinned.url), marker)
      replacements.set(tag, marker)
    }
    bindings.push({ tag, assetId: directorAssetId(source), ...(url || pinned?.url ? { url: url || pinned?.url } : {}) })
  }
  // Match complete tokens once. Prefix names and the contents of encoded mentions are not independent references.
  const tokens = new RegExp(String.raw`@\[asset:[^\]]+\]|${ASSET_REFERENCE_TAG_SOURCE}`, 'gu')
  const prompt = (target.prompt || '').replace(tokens, token => replacements.get(token) ?? token)
  return { prompt, bindings }
}
