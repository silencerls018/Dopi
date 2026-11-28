import { encodeMention, type PromptMentionKind } from '../../assets/promptMentions'
import type { ProjectGenerationCanvasEntry } from '../../project/projectRecordSchema'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import type { MagicReferenceBinding } from '../model/magicReferenceBindings'
import type { DramaVideoAsset } from '../../../../electron/shared/drama/videoAssetDirectory'
import { createDramaVideoLookup } from '../../../../electron/shared/drama/videoReferenceLookup'
import { isVideoVoiceReference, videoAssetReferenceRange } from '../../../../electron/shared/assetReferenceName'
import type { SceneCharacterLooks } from '../../project/videoAssetCatalog'
import { parseOxlycLocalAssetUrl } from '../../../media/oxlycLocalAssetUrl'
import { isBlockingReference } from './referenceFileChoices'

export type ProjectReferenceCandidate = {
  key: string
  canvasId: string
  canvasName: string
  nodeId: string
  title: string
  aliases?: string[]
  url: string
  assetKind: PromptMentionKind
  currentCanvas: boolean
  inCurrentScene?: boolean
  node: GenerationCanvasNode
}

export type MagicReferenceOccurrence = {
  start: number
  end: number
  text: string
}

export type MagicReferenceIntent = {
  key: string
  name: string
  url?: string
  occurrences: MagicReferenceOccurrence[]
  candidates: ProjectReferenceCandidate[]
  structured: boolean
  sceneLook?: 'unique' | 'choose'
  /** The effective source shown as connected in the manual picker. */
  connectedKey?: string
  /** 音色参考行只把 @名称替换成引用 Chip，角色名已在行首，不再重复。 */
  retainName?: boolean
}

const STRUCTURED_MENTION_RE = /@\[asset:([^\]]+)\]/g
type ReferenceCard = Pick<DramaVideoAsset, 'id' | 'name' | 'category' | 'aliases' | 'sourceAssetId' | 'imageUrl'> & {
  imageVersionId?: string; reservedBaseAliases?: string[]
}

function safeDecode(value: string): string {
  try { return decodeURIComponent(value) } catch { return value }
}

function mediaKind(node: GenerationCanvasNode): PromptMentionKind | null {
  const type = node.result?.type
  return type === 'image' || type === 'video' || type === 'audio' ? type : null
}

function normalizeName(value: string): string {
  return value.normalize('NFKC').trim().toLocaleLowerCase()
}

function fileAliases(title: string, fileName = ''): string[] {
  const stem = fileName.replace(/\.(?:png|jpe?g|webp|gif|avif|bmp|tiff?|mp4|mov|m4v|webm|mkv|wav|wave|mp3|m4a|aac|ogg|oga|opus|flac|aiff?|wma|amr|ac3)$/i, '')
  if (title !== fileName && title !== stem) return []
  return [...new Set([stem, fileName])].filter(name => name && name !== title)
}

function candidatesFromNodes(
  canvasId: string,
  canvasName: string,
  nodes: readonly GenerationCanvasNode[],
  currentCanvas: boolean,
  targetNodeId: string,
  lookup: ReturnType<typeof createDramaVideoLookup<ReferenceCard>>,
): ProjectReferenceCandidate[] {
  return nodes.flatMap((node) => {
    if (currentCanvas && node.id === targetNodeId || node.meta?.projectReferenceProxy === true) return []
    const url = node.result?.url?.trim() || ''
    const assetKind = mediaKind(node)
    if (!url || !assetKind) return []
    const match = assetKind === 'image' ? lookup(node) : undefined
    const title = match?.name || node.title.trim()
    if (!title) return []
    const aliases = Array.isArray(node.meta?.referenceAliases) ? node.meta.referenceAliases.filter((s): s is string => typeof s === 'string' && !!s) : []
    const referenceTag = node.meta?.referenceTag
    if (typeof referenceTag === 'string' && referenceTag.startsWith('@') && referenceTag.length > 1) aliases.push(referenceTag.slice(1))
    return [{
      key: `${canvasId}:${node.id}:${url}`,
      canvasId,
      canvasName,
      nodeId: node.id,
      title,
      aliases: match?.aliases || [...new Set([...aliases, ...fileAliases(title, String(node.meta?.audioFilename || node.meta?.fileName || title))])].filter(alias => alias !== title),
      url,
      assetKind,
      currentCanvas,
      node: match ? { ...node, title, meta: { ...node.meta, dramaAssetId: match.card.id, assetId: match.card.id, dramaDisplayName: match.card.name,
        dramaImageVersionId: match.card.imageVersionId,
        referenceAliases: match.aliases, referenceTag: '@' + title } } : node,
    }]
  })
}

/** 当前画布读 live store，其余画布读项目快照，避免活动画布尚未防抖落盘时漏掉刚生成的素材。 */
export function buildProjectReferenceCandidates(input: {
  activeCanvasId: string
  currentCanvasOnly?: boolean
  currentNodes: readonly GenerationCanvasNode[]
  canvases: readonly ProjectGenerationCanvasEntry[]
  targetNodeId: string
  projectAssets?: readonly { id: string; name: string; relativePath?: string; semanticTag?: string; fileName?: string; url: string; thumbUrl?: string; kind: PromptMentionKind; dramaAsset?: ReferenceCard }[]
  projectAssetsLabel?: string
}): ProjectReferenceCandidate[] {
  const activeEntry = input.canvases.find((canvas) => canvas.id === input.activeCanvasId)
  const lookup = createDramaVideoLookup((input.projectAssets || []).flatMap(row => row.dramaAsset ? [{ ...row.dramaAsset, imageUrl: row.url }] : []))
  const currentName = activeEntry?.name
  const sceneNames = new Set(input.canvases.map(canvas => canvas.name))
  const all = [
    ...candidatesFromNodes(
      input.activeCanvasId,
      activeEntry?.name || input.activeCanvasId,
      input.currentNodes,
      true,
      input.targetNodeId,
      lookup,
    ),
    ...(input.currentCanvasOnly ? [] : input.canvases).flatMap((canvas) => canvas.id === input.activeCanvasId
      ? []
      : candidatesFromNodes(canvas.id, canvas.name, canvas.snapshot.nodes, false, input.targetNodeId, lookup)),
    ...(input.projectAssets || []).flatMap((asset): ProjectReferenceCandidate[] => {
      const card = asset.dramaAsset
      const title = card?.name || asset.name.trim().replace(/\.(png|jpe?g|webp|gif|bmp|avif|mp4|webm|mov|mkv|wav|mp3|ogg|m4a)$/i, '') || asset.name.trim()
      const url = asset.url.trim()
      if (!title || !url) return []
      const path = asset.relativePath?.split('/')
      const fileName = path?.pop() || asset.fileName
      const sceneName = path?.[0] && sceneNames.has(path[0]) ? path[0] : undefined
      const synthetic: GenerationCanvasNode = {
        id: `project-asset:${card?.id || asset.id}`,
        kind: 'asset',
        title,
        position: { x: 0, y: 0 },
        categoryId: 'shots',
        meta: { fileName, ...(asset.semanticTag ? { visualTag: asset.semanticTag } : {}),
          ...(card ? { dramaAssetId: card.id, dramaDisplayName: card.name, dramaImageVersionId: card.imageVersionId, assetId: card.id,
            assetType: card.category, referenceTag: '@' + card.name, referenceAliases: card.aliases } : {}) },
        result: { id: asset.id, type: asset.kind, url, thumbnailUrl: asset.thumbUrl, createdAt: 0 },
      }
      return [{
        key: `project-assets:${card?.id || asset.id}:${url}`,
        canvasId: 'project-assets',
        canvasName: sceneName || input.projectAssetsLabel || 'Project assets',
        nodeId: synthetic.id,
        title,
        aliases: card?.aliases ?? fileAliases(title, fileName || title),
        url,
        assetKind: asset.kind,
        currentCanvas: false,
        inCurrentScene: !!sceneName && sceneName === currentName,
        node: synthetic,
      }]
    }),
  ]

  // Keep the source identities until the picker knows which edge is actually connected.
  const seen = new Set<string>()
  const nodeFiles = new Set<string>()
  return all.filter(candidate => {
    const media = normalizeName(candidate.title) + '\u0000' + candidate.url + '\u0000' + (candidate.node.meta?.dramaAssetId || '')
    if (candidate.canvasId === 'project-assets' && nodeFiles.has(media) &&
      !(candidate.inCurrentScene && [candidate.title, ...(candidate.aliases ?? [])].some(isBlockingReference))) return false
    // A classification mirror represents its source. Two independent nodes with the same title still offer a choice.
    const identity = candidate.canvasId + '\u0000' + (candidate.node.meta?.classificationMirrorOf || candidate.nodeId) + '\u0000' + media
    if (seen.has(identity)) return false
    seen.add(identity)
    nodeFiles.add(media)
    return true
  }).map(candidate => {
    if (!candidate.currentCanvas || !currentName) return candidate
    const folder = parseOxlycLocalAssetUrl(candidate.url)?.relativePath.split('/')[0]
    return folder && sceneNames.has(folder) && folder !== currentName ? { ...candidate, inCurrentScene: false } : candidate
  })

}

function overlaps(left: MagicReferenceOccurrence, right: MagicReferenceOccurrence): boolean {
  return left.start < right.end && right.start < left.end
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function hasFollowingName(prompt: string, occurrence: MagicReferenceOccurrence, name: string): boolean {
  // New crew text is "@青龙 青龙：…". Only the trigger is replaced; the authored name stays.
  return new RegExp(`^[\\t ]+${escapeRegExp(name)}(?=[\\t ]*[：:])`, 'u').test(prompt.slice(occurrence.end))
}

type ReferenceName = Pick<MagicReferenceBinding, 'canvasId' | 'nodeId' | 'url' | 'name'>

export function choicesForReferenceUrl(url: string, candidates: readonly ProjectReferenceCandidate[], bindings: readonly ReferenceName[]) {
  const bound = bindings.find(binding => binding.url === url)
  const sameUrl = candidates.filter(candidate => candidate.url === url)
  const anchor = sameUrl.find(row => row.nodeId === bound?.nodeId && row.canvasId === bound.canvasId) || sameUrl[0]
  const name = bound?.name || anchor?.title || ''
  const normalized = normalizeName(name)
  const choices = normalized ? candidates.filter(candidate => candidate === anchor ||
    [candidate.title, ...(candidate.aliases || [])].some(alias => normalizeName(alias) === normalized)) : sameUrl
  return { name, candidates: choices }
}

/**
 * 同时识别两类输入：
 * - 已保存的 `@[asset:url]` 精确标签：按 URL 找节点并补真实连线；
 * - 用户/Agent 写下的普通 `@节点名称`：按项目节点全名精确匹配，再升级成精确标签。
 */
export function findMagicReferenceIntents(
  prompt: string,
  candidates: readonly ProjectReferenceCandidate[],
  bindings: readonly ReferenceName[] = [],
  videoAssetBindings?: unknown,
  sceneLooks?: SceneCharacterLooks,
): MagicReferenceIntent[] {
  const intents: MagicReferenceIntent[] = []
  const occupied: MagicReferenceOccurrence[] = []
  const structured = new RegExp(STRUCTURED_MENTION_RE.source, 'g')
  let match: RegExpExecArray | null
  while ((match = structured.exec(prompt)) !== null) {
    const url = safeDecode(match[1])
    const occurrence = { start: match.index, end: match.index + match[0].length, text: match[0] }
    occupied.push(occurrence)
    const previous = intents.find(intent => intent.url === url)
    if (previous) { previous.occurrences.push(occurrence); continue }
    intents.push({
      key: `url:${url}`,
      ...choicesForReferenceUrl(url, candidates, bindings),
      url,
      occurrences: [occurrence],
      structured: true,
    })
  }

  const byName = new Map<string, ProjectReferenceCandidate[]>()
  for (const candidate of candidates) {
    for (const title of [candidate.title, ...(candidate.aliases || [])]) {
      const rows = byName.get(title) || []
      const inScope = !isBlockingReference(title) || candidate.assetKind === 'image' && (candidate.inCurrentScene ?? candidate.currentCanvas)
      if (inScope && !rows.some(row => row === candidate || candidate.canvasId === 'project-assets' && row.url === candidate.url
        && row.node.meta?.dramaAssetId === candidate.node.meta?.dramaAssetId)) rows.push(candidate)
      byName.set(title, rows)
    }
  }
  const scoped = new Map<string, 'unique' | 'choose'>()
  for (const [name, ids] of sceneLooks ?? []) {
    const rows = byName.get(name) ?? []
    byName.set(name, rows.filter(row => row.assetKind !== 'image' || ids.has(String(row.node.meta?.dramaAssetId || row.node.meta?.assetId))))
    scoped.set(name, ids.size === 1 ? 'unique' : 'choose')
  }
  // A generated shot already chose a specific look. Even if that look is not yet
  // rendered, never silently replace it with a same-name image from a different card.
  if (Array.isArray(videoAssetBindings)) {
    const assignedNames = new Map<string, ProjectReferenceCandidate[]>()
    const assignedAliases = new Map<string, ProjectReferenceCandidate[]>()
    for (const binding of videoAssetBindings) {
      if (typeof binding?.id !== 'string' || typeof binding.name !== 'string') continue
      const selected = candidates.filter(row => {
        const assetId = row.node.meta?.dramaAssetId || row.node.meta?.assetId
        if (assetId) return assetId === binding.id || row.node.meta?.dramaImageVersionId === binding.id
        return binding.id === 'node:' + row.canvasId + ':' + row.nodeId ||
          (binding.nodeId === row.nodeId && binding.canvasId === row.canvasId)
      })
      for (const name of [binding.name, binding.tag]) {
        if (typeof name !== 'string' || !name) continue
        const assigned = name === binding.name ? assignedNames : assignedAliases
        assigned.set(name, [...new Set([...(assigned.get(name) ?? []), ...selected])])
      }
    }
    for (const [name, choices] of [...assignedAliases, ...assignedNames]) { byName.set(name, choices); scoped.delete(name) }
  }
  const names = [...byName].map(([title, rows]) => ({ key: title, title, rows }))
    .sort((left, right) => right.title.length - left.title.length)
  const referenceBlock = videoAssetReferenceRange(prompt)
  const plainRange = referenceBlock ?? { start: 0, end: prompt.length }

  function isVoiceOccurrence(occurrence: MagicReferenceOccurrence, name: string): boolean {
    const prefix = prompt.slice(prompt.lastIndexOf('\n', occurrence.start - 1) + 1, occurrence.start)
    if (referenceBlock && occurrence.start >= referenceBlock.start && occurrence.end <= referenceBlock.end)
      return isVideoVoiceReference(prefix, name)
    return new RegExp(`^\\s*${escapeRegExp(name)}\\s*音色参考\\s*[：:]\\s*$`, 'u').test(prefix)
  }

  for (const group of names) {
    const needle = `@${group.title}`
    const rolePattern = scoped.has(group.key) ? new RegExp(escapeRegExp(needle), 'giu') : undefined
    const occurrences: MagicReferenceOccurrence[] = []
    let from = plainRange.start
    while (from < plainRange.end) {
      if (rolePattern) rolePattern.lastIndex = from
      const start = rolePattern ? rolePattern.exec(prompt)?.index ?? -1 : prompt.indexOf(needle, from)
      if (start < 0 || start + needle.length > plainRange.end) break
      const occurrence = { start, end: start + needle.length, text: needle }
      from = occurrence.end
      // The repeated written name also disambiguates full names containing spaces.
      // "@John Smith John Smith:..." must not match an asset named only "John".
      const writtenName = prompt.slice(start).match(/^@([^\r\n@：:]+?) +\1[\t ]*[：:]/u)?.[1]
      if (writtenName && (rolePattern ? normalizeName(writtenName) !== normalizeName(group.title) : writtenName !== group.title)) continue
      // Follow the reference-name grammar, including variant separators, so a missing
      // @青龙-战甲 or @青龙/侧面 can never silently bind to @青龙.
      const trailing = prompt.slice(occurrence.end, occurrence.end + 2)
      if (trailing && /^(?:[\p{L}\p{N}_\\/·・｜（）()-]|\.(?=[\p{L}\p{N}_\\/·・｜（）()-]))/u.test(trailing)) continue
      if (occupied.some((range) => overlaps(range, occurrence))) continue
      occurrences.push(occurrence)
      occupied.push(occurrence)
    }
    if (!occurrences.length) continue
    const voiceOccurrences = occurrences.filter((occurrence) => isVoiceOccurrence(occurrence, group.title))
    const namedOccurrences = occurrences.filter((occurrence) => !voiceOccurrences.includes(occurrence) && hasFollowingName(prompt, occurrence, group.title))
    const ordinaryOccurrences = occurrences.filter((occurrence) => !voiceOccurrences.includes(occurrence) && !namedOccurrences.includes(occurrence))
    if (voiceOccurrences.length) {
      intents.push({
        key: `voice:${group.key}`,
        name: group.title,
        occurrences: voiceOccurrences,
        candidates: group.rows.filter((candidate) => candidate.assetKind === 'audio'),
        structured: false,
        retainName: false,
      })
    }
    const sceneLook = scoped.get(group.key)
    const pictures = sceneLook ? group.rows.filter(row => row.assetKind === 'image') : group.rows
    if (ordinaryOccurrences.length) {
      intents.push({ key: `name:${group.key}`, name: group.title, occurrences: ordinaryOccurrences, candidates: pictures, structured: false, sceneLook })
    }
    if (namedOccurrences.length) {
      intents.push({ key: `named:${group.key}`, name: group.title, occurrences: namedOccurrences, candidates: pictures, structured: false, retainName: false, sceneLook })
    }
  }

  for (const intent of intents) {
    if (intent.structured && intent.occurrences.some(occurrence => isVoiceOccurrence(occurrence, intent.name))) {
      intent.candidates = intent.candidates.filter(candidate => candidate.assetKind === 'audio')
    }
  }
  return intents.sort((left, right) => left.occurrences[0].start - right.occurrences[0].start)
}

/** 只替换已经成功建立真实引用的普通 @ 名称；按倒序改写，保证每个原始位置不漂移。 */
export function replaceMagicReferenceOccurrences(
  prompt: string,
  replacements: readonly { occurrence: MagicReferenceOccurrence; marker: string }[],
): string {
  let next = prompt
  const ordered = [...replacements].sort((left, right) => right.occurrence.start - left.occurrence.start)
  for (const { occurrence, marker } of ordered) {
    if (next.slice(occurrence.start, occurrence.end) !== occurrence.text) continue
    next = `${next.slice(0, occurrence.start)}${marker}${next.slice(occurrence.end)}`
  }
  return next
}

/**
 * 普通 `@素材名` 升级为结构化引用时，只移除触发符 `@`，保留原素材名作为提示词正文。
 * 例如 `@高岩：满脸血迹` → `[图片引用 Chip] 高岩：满脸血迹`。
 */
export function magicReferenceReplacement(intent: MagicReferenceIntent, candidate: ProjectReferenceCandidate): string {
  const marker = encodeMention(candidate.url)
  return intent.structured || intent.retainName === false ? marker : `${marker} ${intent.name}`
}

export function hasMagicReferenceSyntax(prompt: string): boolean {
  if (prompt.search(STRUCTURED_MENTION_RE) >= 0) return true
  const range = videoAssetReferenceRange(prompt)
  return /@[^\s@，。；;：:,]+/.test(range ? prompt.slice(range.start, range.end) : prompt)
}
