import { encodeMention, type PromptMentionKind } from '../../assets/promptMentions'
import type { ProjectGenerationCanvasEntry } from '../../project/projectRecordSchema'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import type { MagicReferenceBinding } from '../model/magicReferenceBindings'
import type { DramaVideoAsset } from '../../../../electron/shared/drama/videoAssetDirectory'
import { createDramaVideoLookup } from '../../../../electron/shared/drama/videoReferenceLookup'
import { describedAssetReferenceLine, isVideoVoiceReference, repeatedAssetCaption } from '../../../../electron/shared/assetReferenceName'
import { videoReferenceListRanges } from '../../../../electron/shared/drama/sceneAnchorReference'
import type { SceneCharacterLooks } from '../../project/videoAssetCatalog'
import { buildOxlycLocalAssetUrl, parseOxlycLocalAssetUrl } from '../../../../electron/shared/oxlycLocalAssetUrl'
import { referenceAssetKindForNode } from '../agent/referenceEdgeCapability'
import { distinctReferenceFiles, isBlockingReference, isPinnedCardVersion } from './referenceFileChoices'
import { shotDiagramSources } from './shotDiagramSources'
import { decodePromptMentionUrl, parseDramaCardReference } from '../../../../electron/shared/drama/cardReference'
import { referenceFileKey } from '../../../../electron/shared/drama/canvasCardImage'
import { matchTemplateCard } from '../../../../electron/shared/drama/templateReference'
import { isAssetCategory } from '../../assets/categorySource'

type TemplateSource = { id: string; canvasId: string; nodeId: string; names: string[] }

export type ProjectReferenceCandidate = {
  projectId?: string
  publishedCardId?: string
  /** Stable owner for a numbered historical file in the library. */
  sourceAssetId?: string
  /** A library base card whose published reference file is also its approved image. */
  approvedBaseCardId?: string
  /** Present only in the explicit role picker. The file's physical location can differ from its scene. */
  roleLook?: { sceneIds: readonly string[]; current: boolean; recommended: boolean }
  templateSource?: TemplateSource
  publishedImageVersionId?: string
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
  templateSource?: TemplateSource
  localMediaPending?: boolean
  /** A bare library name has an authoritative selection, or is awaiting approval. */
  libraryName?: boolean
  /** An older smart link imported an ordinary project file. Only a click may replace its chip. */
  offerApprovedReplacement?: boolean
  legacyCard?: boolean
  /** The canvas file supersedes this logical asset card for the target video. */
  localCardReplacement?: boolean
  /** A saved physical file takes precedence over a name or logical card in the prompt. */
  pinnedFile?: boolean
  followCardId?: string
  /** Verified file URL when an older audio chip encoded its local path twice. */
  canonicalUrl?: string
  key: string
  name: string
  url?: string
  occurrences: MagicReferenceOccurrence[]
  candidates: ProjectReferenceCandidate[]
  structured: boolean
  sceneLook?: 'unique' | 'choose'
  /** The effective source shown as connected in the manual picker. */
  connectedKey?: string
  /** Older upload without a chip, alongside this card's explicitly referenced final. */
  extraVersion?: { cardId: string; index: number }
  /** 音色参考行只把 @名称替换成引用 Chip，角色名已在行首，不再重复。 */
  retainName?: boolean
}

const STRUCTURED_MENTION_RE = /@\[asset:([^\]]+)\]/g
type ReferenceCard = Pick<DramaVideoAsset, 'id' | 'name' | 'category' | 'aliases' | 'sourceAssetId' | 'imageUrl' | 'finalImageUrl'> & {
  imageVersionId?: string; reservedBaseAliases?: string[]; canvasIds?: readonly string[]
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
      ...(match && { publishedCardId: match.card.id, sourceAssetId: match.card.sourceAssetId, publishedImageVersionId: match.card.imageVersionId }),
      ...(match && !match.card.sourceAssetId && match.card.finalImageUrl === url && !node.meta?.canvasTitleOverride && {
        approvedBaseCardId: match.card.id,
      }),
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
  projectId?: string
  purpose?: 'manualLink' | 'automatic'
  activeCanvasId: string
  currentNodes: readonly GenerationCanvasNode[]
  canvases: readonly ProjectGenerationCanvasEntry[]
  targetNodeId: string
  shotDiagrams?: ReturnType<typeof shotDiagramSources>
  projectAssets?: readonly { id: string; name: string; relativePath?: string; semanticTag?: string; fileName?: string; url: string; thumbUrl?: string; kind: PromptMentionKind; dramaAsset?: ReferenceCard }[]
  projectAssetsLabel?: string
}): ProjectReferenceCandidate[] {
  const activeEntry = input.canvases.find((canvas) => canvas.id === input.activeCanvasId)
  const diagrams = input.shotDiagrams ?? (input.currentNodes.some(node => node.id === input.targetNodeId && node.kind === 'video')
    ? shotDiagramSources(input.activeCanvasId, input.currentNodes, input.canvases) : undefined)
  const cards = (input.projectAssets || []).flatMap(row => row.dramaAsset ? [{ ...row.dramaAsset, imageUrl: row.url }] : [])
  const lookup = createDramaVideoLookup(cards)
  // Evaluate the imported slots once per directory pass, including when the library file is already on a canvas.
  const templates = new Map<string, TemplateSource | undefined>()
  if (input.projectId && cards.length) for (const node of input.currentNodes) {
    const card = matchTemplateCard(node, cards, input.projectId, input.activeCanvasId, input.purpose)
    if (!card) continue
    templates.set(card.id, templates.has(card.id) ? undefined : {
      id: String(node.meta?.assetId), canvasId: input.activeCanvasId, nodeId: node.id,
      names: [...new Set([node.title.trim(), card.name, ...card.aliases])],
    })
  }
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
    ...input.canvases.flatMap((canvas) => canvas.id === input.activeCanvasId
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
        meta: { fileName, ...(card || asset.semanticTag ? { visualTag: card?.category ?? asset.semanticTag } : {}),
          ...(card ? { dramaAssetId: card.id, dramaDisplayName: card.name, dramaImageVersionId: card.imageVersionId, assetId: card.id,
            assetType: card.category, referenceTag: '@' + card.name, referenceAliases: card.aliases } : {}) },
        result: { id: asset.id, type: asset.kind, url, thumbnailUrl: asset.thumbUrl, createdAt: 0 },
      }
      return [{
        key: `project-assets:${card?.id || asset.id}:${url}`,
        canvasId: 'project-assets',
        ...(card && { publishedCardId: card.id, sourceAssetId: card.sourceAssetId, publishedImageVersionId: card.imageVersionId }),
        ...(card && !card.sourceAssetId && card.finalImageUrl === url && { approvedBaseCardId: card.id }),
        canvasName: sceneName || input.projectAssetsLabel || 'Project assets',
        nodeId: synthetic.id,
        title,
        aliases: card?.aliases ?? fileAliases(title, fileName || title),
        url,
        assetKind: asset.kind,
        currentCanvas: false,
        inCurrentScene: card?.canvasIds?.includes(input.activeCanvasId) || (!!sceneName && sceneName === currentName),
        node: synthetic,
      }]
    }),
  ]

  // Keep the source identities until the picker knows which edge is actually connected.
  const seen = new Set<string>()
  const nodeFiles = new Set<string>()
  // A classification mirror may have the same identity as its storyboard source.
  // Visit the categorized view first so the surviving link points to the right board.
  const originals = all.filter(row => row.currentCanvas && row.assetKind === 'image' && isAssetCategory(row.node.categoryId))
  const preferred = new Set(originals)
  return [...originals, ...all.filter(row => !preferred.has(row))].filter(candidate => {
    if (input.projectId && !isReferenceUrlInProject(candidate.url, input.projectId)) return false
    if (diagrams?.urls.has(candidate.url) && !(candidate.currentCanvas || candidate.inCurrentScene)) return false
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
    if (input.projectId) candidate = { ...candidate, projectId: input.projectId }
    const source = candidate.approvedBaseCardId && templates.get(candidate.approvedBaseCardId)
    if (source && candidate.assetKind === 'image') candidate = { ...candidate, templateSource: source }
    if (!candidate.currentCanvas || !currentName) return candidate
    const folder = parseOxlycLocalAssetUrl(candidate.url)?.relativePath.split('/')[0]
    return folder && sceneNames.has(folder) && folder !== currentName ? { ...candidate, inCurrentScene: false } : candidate
  })

}

/** A file placed on a canvas may still carry another project's local asset URL. */
export function isReferenceUrlInProject(url: string, projectId: string): boolean {
  return !/^oxlyc-local:/iu.test(url) || parseOxlycLocalAssetUrl(url)?.projectId === projectId
}

function overlaps(left: { start: number; end: number }, right: MagicReferenceOccurrence): boolean {
  return left.start < right.end && right.start < left.end
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

type ReferenceName = Pick<MagicReferenceBinding, 'canvasId' | 'nodeId' | 'url' | 'name'>

/** A stock copy on the canvas can still have the base name after the old file has left the library. */
function approvedNameChoice(intent: MagicReferenceIntent, local: readonly ProjectReferenceCandidate[], connected: readonly ReferenceName[]) {
  if (!local.length) return
  const name = normalizeName(intent.name)
  const approved = intent.candidates.find(row => row.approvedBaseCardId && normalizeName(row.title) === name)
  if (!approved?.approvedBaseCardId) return
  const id = approved.approvedBaseCardId
  const compatible = (row: ProjectReferenceCandidate) => {
    if (row.approvedBaseCardId === id && row.url === approved.url) return true
    if (row.node.meta?.dramaAssetId !== id || row.node.meta?.canvasTitleOverride) return false
    if (row.node.result?.id !== 'drama-video:' + id && row.node.meta?.dramaFollowCardId !== id) return false
    return !connected.some(bound => bound.canvasId === row.canvasId && bound.nodeId === row.nodeId && bound.url === row.url)
  }
  if (local.every(compatible) && intent.candidates.every(compatible)) return approved
}

/** A local asset awaiting output still owns its title in its canvas. */
export function pendingCanvasReferenceNames(nodes: readonly GenerationCanvasNode[]) {
  const names = new Map<string, Array<{ id: string; title: string; kind: PromptMentionKind }>>()
  for (const node of nodes) {
    if (node.result?.url || node.meta?.projectReferenceProxy || node.meta?.classificationMirrorOf) continue
    const kind = mediaKind(node) || referenceAssetKindForNode(node)
    const name = normalizeName(node.title)
    if (name && kind) names.set(name, [...(names.get(name) ?? []), { id: node.id, title: node.title.trim(), kind }])
  }
  return names
}

function recoverEncodedAudioUrl(url: string, projectId?: string): string | undefined {
  if (!projectId || !url.includes('%25') || /[?#]|%(?:2f|5c)/i.test(url)) return
  const local = parseOxlycLocalAssetUrl(url)
  if (!local || local.projectId !== projectId) return
  try {
    const parts = local.relativePath.split('/').map(part => decodeURIComponent(part))
    if (parts.some(part => /[\\/\0]/u.test(part))) return
    return buildOxlycLocalAssetUrl(projectId, parts.join('/'))
  } catch { return }
}

export function choicesForReferenceUrl(url: string, candidates: readonly ProjectReferenceCandidate[], bindings: readonly ReferenceName[], projectId?: string) {
  const bound = bindings.find(binding => binding.url === url)
  const sameUrl = candidates.filter(candidate => candidate.url === url)
  if (!sameUrl.length) {
    const canonicalUrl = recoverEncodedAudioUrl(url, projectId)
    if (canonicalUrl) {
      const exact = candidates.filter(candidate => candidate.url === canonicalUrl && candidate.assetKind === 'audio')
      if (exact.length) return { name: bound?.name || exact[0].title, candidates: exact, canonicalUrl }
    }
  }
  const anchor = sameUrl.find(row => row.nodeId === bound?.nodeId && row.canvasId === bound.canvasId) || sameUrl[0]
  const name = bound?.name || anchor?.title || ''
  const normalized = normalizeName(name)
  // Untitled outputs share their media type, not their identity.
  if (isDefaultImageName(name) && (!anchor || anchor.assetKind === 'image')) return { name, candidates: sameUrl }
  const choices = normalized ? candidates.filter(candidate => candidate === anchor ||
    [candidate.title, ...(candidate.aliases || [])].some(alias => normalizeName(alias) === normalized)) : sameUrl
  return { name, candidates: choices }
}

export function isDefaultImageName(name: string): boolean {
  return /^(?:图片|图像|image|photo|picture)$/iu.test(name.normalize('NFKC').trim())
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
  projectId?: string,
  targetKind?: GenerationCanvasNode['kind'],
  localPending?: { names: ReturnType<typeof pendingCanvasReferenceNames>; targetId: string; inputs?: ReadonlySet<string> },
): MagicReferenceIntent[] {
  const intents: MagicReferenceIntent[] = []
  const occupied: { start: number; end: number }[] = []
  const structured = new RegExp(STRUCTURED_MENTION_RE.source, 'g')
  let filesByKey: Map<string, ProjectReferenceCandidate[]> | undefined
  // A saved file can outlive the canvas node that originally supplied it.
  function pinnedFileChoices(binding: { imageUrl: string; canvasId?: unknown; nodeId?: unknown }, kind?: PromptMentionKind) {
    const url = binding.imageUrl
    if (parseDramaCardReference(url) || (projectId && !isReferenceUrlInProject(url, projectId))) return []
    if (!filesByKey) {
      filesByKey = new Map()
      for (const row of candidates) {
        const key = referenceFileKey('file', row.url)
        const copies = filesByKey.get(key)
        if (copies) copies.push(row)
        else filesByKey.set(key, [row])
      }
    }
    const copies = filesByKey.get(referenceFileKey('file', url)) ?? []
    const files = kind ? copies.filter(row => row.assetKind === kind) : copies
    const owner = files.find(row => row.canvasId === binding.canvasId && row.nodeId === binding.nodeId)
    return owner ? [owner] : distinctReferenceFiles(files)
  }
  let match: RegExpExecArray | null
  while ((match = structured.exec(prompt)) !== null) {
    const url = decodePromptMentionUrl(match[1])
    const card = parseDramaCardReference(url)
    const occurrence = { start: match.index, end: match.index + match[0].length, text: match[0] }
    occupied.push(occurrence)
    const previous = intents.find(intent => intent.url === url)
    if (previous) { previous.occurrences.push(occurrence); continue }
    const saved = card && card.projectId === projectId && Array.isArray(videoAssetBindings)
      ? videoAssetBindings.find(row => row && (row.id === card.assetId || row.replacesCardId === card.assetId) &&
        typeof row.imageUrl === 'string' && !!row.imageUrl) : undefined
    intents.push({
      key: `url:${url}`,
      ...(card ? { name: card.name, legacyCard: true,
        ...(saved && { pinnedFile: true }),
        candidates: saved ? pinnedFileChoices(saved, 'image') : card.projectId === projectId ? candidates.filter(candidate =>
          candidate.assetKind === 'image' && !parseDramaCardReference(candidate.url) &&
          (candidate.publishedCardId === card.assetId || candidate.publishedImageVersionId === card.assetId)) : [] }
        : choicesForReferenceUrl(url, candidates, bindings, projectId)),
      url,
      occurrences: [occurrence],
      structured: true,
    })
  }

  const byName = new Map<string, ProjectReferenceCandidate[]>()
  const localTitles = new Map<string, ProjectReferenceCandidate[]>()
  const templateFiles = new Map<string, ProjectReferenceCandidate[]>()
  for (const candidate of candidates) {
    if (candidate.templateSource && targetKind === 'video' && projectId && candidate.projectId === projectId) {
      for (const label of candidate.templateSource.names) {
        const name = normalizeName(label)
        templateFiles.set(name, [...(templateFiles.get(name) ?? []), candidate])
      }
    }
    if (candidate.currentCanvas && (!isBlockingReference(candidate.title) || candidate.inCurrentScene !== false && candidate.assetKind === 'image')) {
      const name = normalizeName(candidate.title)
      localTitles.set(name, [...(localTitles.get(name) ?? []), candidate])
    }
    for (const title of [candidate.title, ...(candidate.aliases || [])]) {
      const rows = byName.get(title) || []
      const inScope = !isBlockingReference(title) || candidate.assetKind === 'image' && (candidate.inCurrentScene ?? candidate.currentCanvas)
      if (inScope && !rows.some(row => row === candidate || candidate.canvasId === 'project-assets' && row.url === candidate.url
        && row.node.meta?.dramaAssetId === candidate.node.meta?.dramaAssetId)) rows.push(candidate)
      byName.set(title, rows)
    }
  }
  const audioByName = new Map([...byName].map(([name, rows]) => [name, rows.filter(row => row.assetKind === 'audio')]))
  const scoped = new Map<string, 'unique' | 'choose'>()
  for (const rows of localPending?.names.values() ?? []) {
    for (const row of rows) if (row.id !== localPending?.targetId && !byName.has(row.title)) byName.set(row.title, [])
  }
  for (const [name, ids] of sceneLooks ?? []) {
    const rows = byName.get(name) ?? []
    byName.set(name, rows.filter(row => row.assetKind !== 'image' || ids.has(String(row.node.meta?.dramaAssetId || row.node.meta?.assetId))))
    scoped.set(name, ids.size === 1 ? 'unique' : 'choose')
  }
  // Keep the directory candidates separate from legacy node and file bindings.
  // A deleted canvas node can leave its original import in the project browser.
  const libraryImages = new Map<string, ProjectReferenceCandidate[]>()
  if (targetKind === 'video' && sceneLooks?.libraryByName) {
    for (const row of candidates) {
      if (!row.publishedCardId || row.assetKind !== 'image') continue
      const images = libraryImages.get(row.publishedCardId)
      if (images) images.push(row)
      else libraryImages.set(row.publishedCardId, [row])
    }
    for (const label of sceneLooks.unavailableNames ?? [])
      if (label && !byName.has(label) && prompt.includes('@' + label)) byName.set(label, [])
  }
  // Keep physical files and explicit versions pinned. A logical card can yield to the canvas.
  const pinnedNames = new Set<string>()
  const savedFileNames = new Set<string>()
  if (Array.isArray(videoAssetBindings)) {
    const assignedNames = new Map<string, ProjectReferenceCandidate[]>()
    const assignedAliases = new Map<string, ProjectReferenceCandidate[]>()
    for (const binding of videoAssetBindings) {
      if (typeof binding?.id !== 'string' || typeof binding.name !== 'string') continue
      const file = typeof binding.imageUrl === 'string' && !!binding.imageUrl
      const node = typeof binding.canvasId === 'string' && typeof binding.nodeId === 'string'
      const pinned = file || node || binding.id.startsWith('node:') || isPinnedCardVersion(binding.id, candidates)
      const selected = file ? pinnedFileChoices(binding) : candidates.filter(row => {
        if (node) return binding.nodeId === row.nodeId && binding.canvasId === row.canvasId
        const assetId = row.node.meta?.dramaAssetId || row.node.meta?.assetId
        if (assetId) return assetId === binding.id || row.node.meta?.dramaImageVersionId === binding.id
        return binding.id === 'node:' + row.canvasId + ':' + row.nodeId ||
          (binding.nodeId === row.nodeId && binding.canvasId === row.canvasId)
      })
      for (const name of [binding.name, binding.tag]) {
        if (typeof name !== 'string' || !name) continue
        const assigned = name === binding.name ? assignedNames : assignedAliases
        assigned.set(name, [...new Set([...(assigned.get(name) ?? []), ...selected])])
        if (pinned) pinnedNames.add(normalizeName(name))
        if (file) savedFileNames.add(normalizeName(name))
      }
    }
    for (const [name, choices] of [...assignedAliases, ...assignedNames]) {
      byName.set(name, choices); scoped.delete(name)
    }
  }
  const referenceBlocks = videoReferenceListRanges(prompt)
  const inReferenceList = (start: number, end: number) =>
    referenceBlocks.some(range => start >= range.start && end <= range.end)
  if (targetKind === 'video') for (const referenceBlock of referenceBlocks) {
    // Explicit shot materials and authored "@name name: description" rows can precede their files.
    const section = prompt.slice(referenceBlock.start, referenceBlock.end)
    // A former direct file can be restored as "@图片 <caption>" after its source changes.
    // Keep it addressable even if the last untitled node has since been deleted.
    for (const match of section.matchAll(/^[ \t]*(?:[-*+][ \t]+)?@([^\s@]+)[ \t]+/gmu)) {
      if (isDefaultImageName(match[1]) && !byName.has(match[1])) byName.set(match[1], [])
    }
    const declarations = section.matchAll(/^[\t ]*(?:[-*+][\t ]+)?@([^\r\n@：:]+?)[\t ]+\1[\t ]*[：:]/gmu)
    for (const name of ['分镜', '分镜图', '站位', '站位图', ...Array.from(declarations, match => match[1])]) {
      if (!byName.has(name)) byName.set(name, [])
    }
  }
  const names = [...byName].map(([title, rows]) => ({ key: title, title, rows }))
    .sort((left, right) => right.title.length - left.title.length)
  const plainRange = { start: referenceBlocks[0]?.start ?? 0, end: referenceBlocks.at(-1)?.end ?? prompt.length }
  const declaredNames = new Map<number, string>()
  for (const row of prompt.slice(plainRange.start, plainRange.end).matchAll(/[^\r\n]+/gu)) {
    const name = describedAssetReferenceLine.exec(row[0])?.[1]
    if (!name) continue
    const at = plainRange.start + row.index + row[0].indexOf('@')
    if (referenceBlocks.length && !inReferenceList(at, at + name.length + 1)) continue
    declaredNames.set(at, name)
    const end = at + 1 + name.length
    occupied.push({ start: end, end: plainRange.start + row.index + row[0].length })
  }

  function isVoiceOccurrence(occurrence: MagicReferenceOccurrence, name: string): boolean {
    const prefix = prompt.slice(prompt.lastIndexOf('\n', occurrence.start - 1) + 1, occurrence.start)
    if (inReferenceList(occurrence.start, occurrence.end))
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
      const occurrence = { start, end: start + needle.length, text: prompt.slice(start, start + needle.length) }
      from = occurrence.end
      if (referenceBlocks.length && !inReferenceList(start, from)) continue
      const declared = declaredNames.get(start)
      if (declared && (rolePattern ? normalizeName(declared) !== normalizeName(group.title) : declared !== group.title)) continue
      // The repeated written name also disambiguates full names containing spaces.
      // "@John Smith John Smith:..." must not match an asset named only "John".
      const writtenName = prompt.slice(start).match(/^@([^\r\n@]+)[\t ]+\1/u)?.[1]
      if (writtenName && repeatedAssetCaption(prompt.slice(start + 1 + writtenName.length), writtenName) &&
        (rolePattern ? normalizeName(writtenName) !== normalizeName(group.title) : writtenName !== group.title)) continue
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
    const templateRows = templateFiles.get(normalizeName(group.title))
    const namedOccurrences = occurrences.filter((occurrence) => !voiceOccurrences.includes(occurrence) &&
      (declaredNames.has(occurrence.start) || repeatedAssetCaption(prompt.slice(occurrence.end), occurrence.text.slice(1)) ||
        templateRows?.some(row => row.templateSource?.names.some(label => repeatedAssetCaption(prompt.slice(occurrence.end), label)))))
    const ordinaryOccurrences = occurrences.filter((occurrence) => !voiceOccurrences.includes(occurrence) && !namedOccurrences.includes(occurrence))
    if (voiceOccurrences.length) {
      intents.push({
        key: `voice:${group.key}`,
        name: group.title,
        occurrences: voiceOccurrences,
        candidates: audioByName.get(group.key)?.length ? audioByName.get(group.key)! : group.rows.filter(row => row.assetKind === 'audio'),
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

  // A legacy shot may point at the empty importer node by its former ID and long name.
  // Never transfer a selected file, an explicit edge or a competing local draft to the library.
  function recoverTemplate(intent: MagicReferenceIntent) {
    if (!localPending || intent.pinnedFile || intent.key.startsWith('voice:') ||
      (intent.structured && !intent.legacyCard) || isBlockingReference(intent.name) || /^分镜(?:图)?$/u.test(intent.name)) return
    const options = templateFiles.get(normalizeName(intent.name))
    if (!options?.length || new Set(options.map(row => row.approvedBaseCardId)).size !== 1) return
    const [candidate] = distinctReferenceFiles(options)
    const source = candidate.templateSource!
    if (localPending.inputs?.has(source.nodeId) || source.nodeId === localPending.targetId) return
    if (intent.legacyCard && (!intent.candidates.includes(candidate) ||
      parseDramaCardReference(intent.url || '')?.assetId !== candidate.approvedBaseCardId)) return
    for (const label of source.names) {
      const key = normalizeName(label)
      const looks = sceneLooks?.scopedRoles?.get(key) ?? sceneLooks?.get(label)
      if (looks && (looks.size !== 1 || !looks.has(candidate.approvedBaseCardId!))) return
      if (localPending.names.get(key)?.some(row => row.kind === 'image' && row.id !== source.nodeId)) return
      if (localTitles.get(key)?.some(row => row.assetKind === 'image' && row.url !== candidate.url)) return
    }
    if (Array.isArray(videoAssetBindings)) {
      const related = videoAssetBindings.filter(row => row && (row.nodeId === source.nodeId ||
        source.names.includes(row.name) || source.names.includes(row.tag)))
      if (related.some(row => row.id !== source.id || row.nodeId !== source.nodeId || row.canvasId !== source.canvasId ||
        row.referencePolicy || row.imageUrl || row.imageVersionId || row.replacesCardId)) return
    }
    intent.candidates = [candidate]
    intent.templateSource = source
    intent.followCardId = candidate.approvedBaseCardId
    return true
  }
  function preferLibraryName(intent: MagicReferenceIntent) {
    if (targetKind !== 'video' || intent.structured || intent.key.startsWith('voice:') ||
      isBlockingReference(intent.name) || /^分镜(?:图)?$/u.test(intent.name)) return
    const name = normalizeName(intent.name)
    const group = sceneLooks?.libraryByName?.get(name)
    if (!group?.length) return
    const role = sceneLooks?.scopedRoles?.get(name)
    const scope = role ?? sceneLooks?.get(intent.name) ?? (sceneLooks && [...sceneLooks].find(([label]) => normalizeName(label) === name)?.[1])
    const cards = scope ? group.filter(card => scope.has(card.id)) : group
    const saved = Array.isArray(videoAssetBindings) ? videoAssetBindings.filter(row => row &&
      [row.name, row.tag].some(label => typeof label === 'string' && normalizeName(label) === name)) : []
    // Physical chips and deliberate user choices remain authoritative. A template's
    // remembered file alone is not evidence that the user picked that version.
    if (saved.some(row => {
      if (typeof row.id !== 'string' || row.referencePolicy === 'pinned' || row.imageVersionId ||
        row.replacesCardId || isPinnedCardVersion(row.id, candidates) || localPending?.inputs?.has(row.nodeId)) return true
      if (!row.imageUrl) return false
      if (!row.nodeId || !row.canvasId || typeof row.imageUrl !== 'string' ||
        projectId && !isReferenceUrlInProject(row.imageUrl, projectId)) return true
      return [row.name, row.tag].some(label => typeof label === 'string' && normalizeName(label) !== name)
    })) return
    if (intent.candidates.some(row => row.currentCanvas && localPending?.inputs?.has(row.nodeId)) ||
      localTitles.get(name)?.some(row => localPending?.inputs?.has(row.nodeId))) return
    if (!role && localPending?.names.get(name)?.some(row => row.kind === 'image' && row.id !== localPending.targetId)) return
    const selected = cards.filter(card => card.imageUrl && (card.videoProvisional || card.imageUrl === card.finalImageUrl))
    const choices = distinctReferenceFiles(selected.flatMap(card => (libraryImages.get(card.id) ?? [])
      .filter(row => (card.videoProvisional || row.approvedBaseCardId === card.id) && row.url === card.imageUrl)))
    if (!choices.length) {
      // Older directories do not distinguish temporary selections from working media.
      if (!selected.length && cards.some(card => card.imageUrl && !card.candidateOnly)) return
      if (!group.some(card => card.category === 'character') && intent.candidates.length) return
    }
    intent.libraryName = true
    intent.pinnedFile = false
    intent.candidates = choices
    intent.sceneLook = choices.length === 1 && (!role || role.size === 1) ? 'unique' : 'choose'
    if (choices.length === 1 && choices[0].approvedBaseCardId) intent.followCardId = choices[0].approvedBaseCardId
    return true
  }
  for (const intent of intents) {
    if (!intent.structured && !intent.key.startsWith('voice:') && savedFileNames.has(normalizeName(intent.name))) intent.pinnedFile = true
    if (templateFiles.size && recoverTemplate(intent)) continue
    if (preferLibraryName(intent)) continue
    if (!intent.structured && !isBlockingReference(intent.name) && !/^分镜(?:图)?$/u.test(intent.name)) {
      const name = normalizeName(intent.name)
      const required = intent.key.startsWith('voice:') ? 'audio' : scoped.has(intent.name) ? 'image' : undefined
      const pinned = !intent.key.startsWith('voice:') && pinnedNames.has(name)
      const otherStates = !pinned && required === 'image' ? sceneLooks?.otherStates?.get(name) : undefined
      const exact = (pinned ? intent.candidates : localTitles.get(name) ?? []).filter(row =>
        row.currentCanvas && normalizeName(row.title) === name && (!required || row.assetKind === required) &&
        !otherStates?.has(row.publishedCardId || String(row.node.meta?.dramaAssetId || row.node.meta?.assetId)))
      const pending = !pinned && localPending?.names.get(name)?.some(row =>
        row.id !== localPending.targetId && (!required || row.kind === required))
      if (targetKind === 'video' && !pinned && !pending && !intent.key.startsWith('voice:')) {
        const approved = approvedNameChoice(intent, exact, bindings)
        if (approved) {
          intent.candidates = [approved]
          intent.followCardId = approved.approvedBaseCardId
          continue
        }
      }
      if (exact.length || pending) {
        const connected = exact.find(row => bindings.some(bound => bound.canvasId === row.canvasId && bound.nodeId === row.nodeId && bound.url === row.url))
        intent.candidates = distinctReferenceFiles(exact, connected?.key)
        intent.sceneLook = pending ? 'choose' : undefined
        if (pending && !exact.length) intent.localMediaPending = true
      } else if (!pinned && !required && intent.candidates.some(row => !row.currentCanvas && row.canvasId !== 'project-assets' &&
        row.assetKind === 'image' && normalizeName(row.title) === name)) {
        // Loose files can survive a deletion. They must not compete with a live
        // sibling of the same name. Keep real library choices and other media.
        intent.candidates = intent.candidates.filter(row => row.canvasId !== 'project-assets' || row.publishedCardId || row.assetKind !== 'image')
      }
    }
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
  const ranges = videoReferenceListRanges(prompt)
  const plain = /@[^\s@，。；;：:,]+/
  return ranges.length ? ranges.some(range => plain.test(prompt.slice(range.start, range.end))) : plain.test(prompt)
}
