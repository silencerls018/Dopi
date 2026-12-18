import { decodePromptMentionUrl, parseDramaCardReference } from '../../../../electron/shared/drama/cardReference'
import { encodeMention } from '../../assets/promptMentions'
import { videoReferenceListRanges } from '../../../../electron/shared/drama/sceneAnchorReference'
import { parseOxlycLocalAssetUrl } from '../../../../electron/shared/oxlycLocalAssetUrl'
import type { GenerationCanvasNode, GenerationCanvasSnapshot, GenerationNodeResult } from './generationCanvasTypes'

/** Whole cards, including all their versions. Node identities are scoped to their own scene. */
export type LibraryRemoval = {
  ids: ReadonlySet<string>
  sources: ReadonlyMap<string, ReadonlyMap<string, string>>
  images: ReadonlyMap<string, string>
}

type Target = {
  projectId: string
  canvasId: string
  assetId?: string
  sourceNodeId?: string
  deletedFinalIds?: readonly string[]
  urls: readonly string[]
  fileDeleted?: boolean
  library?: LibraryRemoval
}
type Row = Record<string, unknown>
const text = (value: unknown) => typeof value === 'string' ? value.trim() : ''
const object = (value: unknown): value is Row => !!value && typeof value === 'object' && !Array.isArray(value)
const rows = (value: unknown): Row[] => Array.isArray(value) ? value.filter(object) : []
const normalize = (value: string) => value.normalize('NFKC').toLowerCase().trim()

// A thumbnail can be deleted without losing the original. Never promote a historical result implicitly.
function removeFile(node: GenerationCanvasNode, deleted: (value: unknown) => boolean): GenerationCanvasNode {
  const clean = (item: GenerationNodeResult) => {
    if (deleted(item.url || item.providerUrl || item.thumbnailUrl)) return
    if (deleted(item.thumbnailUrl) || deleted(item.providerUrl)) {
      const next = { ...item }
      if (deleted(item.thumbnailUrl)) delete next.thumbnailUrl
      if (deleted(item.providerUrl)) delete next.providerUrl
      return next
    }
    return item
  }
  const result = node.result && clean(node.result)
  const history = node.history?.flatMap(item => clean(item) ?? [])
  if (result === node.result && history?.length === node.history?.length &&
    !history?.some((item, index) => item !== node.history?.[index])) return node
  return { ...node, result, history, ...(!result && node.result && node.status === 'success' && { status: 'idle' as const }) }
}

const referenceFields = new Set([
  'referenceImages', 'referenceImageUrls', 'referenceImageUrl', 'referenceVideoUrls', 'referenceAudioUrls',
  'reference_image_urls', 'reference_video_urls', 'reference_audio_urls', 'orderedReferenceImages', 'upstreamResultUrls',
  'firstFrameUrl', 'lastFrameUrl', 'first_frame_url', 'last_frame_url', 'sourceVideoUrl',
  'firstFrameRef', 'firstFrameReference', 'lastFrameRef', 'lastFrameReference', 'referencedNodeId', 'blockingBaseImageNodeId',
])

/** Remove exact file values from live controls, including nested model slots. Keep authored text and run logs intact. */
function cleanValues(value: unknown, drop: (value: string) => boolean, richText = false): unknown {
  if (typeof value === 'string') return !richText && drop(value) ? undefined : value
  if (Array.isArray(value)) {
    const next = value.map(item => cleanValues(item, drop, richText))
    return next.some((item, i) => item !== value[i]) ? next.filter(item => item !== undefined) : value
  }
  if (!object(value)) return value
  if (richText && object(value.attrs) && (value.type === 'assetMention' && drop(text(value.attrs.url)) ||
    value.type === 'image' && drop(text(value.attrs.src)))) {
    const caption = text(value.attrs.referenceCaption)
    return caption ? { type: 'text', text: caption } : undefined
  }
  let next: Row | undefined
  for (const [key, item] of Object.entries(value)) {
    const clean = cleanValues(item, drop, richText)
    if (clean === item) continue
    next ??= { ...value }
    if (clean === undefined) delete next[key]
    else next[key] = clean
  }
  return next ?? value
}

/**
 * A deleted library card relinquishes its references, not the shared media. A confirmed file deletion
 * targets only that path (never equal bytes elsewhere). The caller owns removal of the category node.
 */
export function unlinkDeletedAsset(snapshot: GenerationCanvasSnapshot, target: Target): GenerationCanvasSnapshot {
  const { projectId, canvasId, fileDeleted } = target
  const library = fileDeleted ? undefined : target.library
  const assetId = fileDeleted ? undefined : target.assetId
  const deletedFinals = new Set(fileDeleted ? target.deletedFinalIds : undefined)
  const key = (value: unknown) => {
    const url = text(value)
    const local = parseOxlycLocalAssetUrl(url)
    return local ? local.projectId === projectId ? 'local:' + local.relativePath : '' : url
  }
  const files = new Set(target.urls.map(key).filter(Boolean))
  const deleted = (url: unknown) => files.has(key(url))
  const family = (id: unknown) => library ? library.ids.has(text(id).split(':image:')[0]) :
    !!assetId && (id === assetId || text(id).startsWith(assetId + ':image:'))
  // An older version may still be pinned by its own immutable card ID. Its suffix can be a
  // media key, a URL or an opaque legacy token. Unknown versions are never assumed to be the final.
  const versions = new Set<string>()
  const owns = (id: unknown) => {
    if (!family(id)) return false
    if (!files.size || id === assetId || versions.has(text(id))) return true
    try {
      const media = decodeURIComponent(text(id).slice((assetId + ':image:').length))
      return deleted(media) || files.has('local:' + media)
    } catch { return false }
  }
  const sources = new Set(library?.sources.get(canvasId)?.keys())
  const lostResults = new Set<string>()
  const byId = new Map(snapshot.nodes.map(node => [node.id, node]))
  if (!fileDeleted && target.sourceNodeId) sources.add(target.sourceNodeId)
  for (const node of snapshot.nodes) {
    const meta = node.meta
    if (fileDeleted) {
      const primary = node.result ?? node.history?.[0]
      if (primary && deleted(primary.url || primary.providerUrl || primary.thumbnailUrl)) sources.add(node.id)
      for (const row of [node.result, ...(node.history ?? [])]) {
        if (!row) continue
        if (deleted(row.url || row.providerUrl || row.thumbnailUrl)) lostResults.add(node.id + ':' + row.id)
      }
    } else if (!library) {
      const ids = [meta?.dramaAssetId, meta?.assetId, meta?.dramaImageVersionId]
      const url = node.result?.url
      if (deleted(url)) for (const id of ids) if (family(id)) versions.add(text(id))
      if (owns(meta?.dramaFollowCardId) || (files.size && url ? deleted(url) && ids.some(family) : ids.some(owns))) sources.add(node.id)
    }
  }
  if (!files.size && !sources.size && !assetId && !deletedFinals.size && !library?.ids.size) return snapshot
  const sourceRef = (value: string) => sources.has(value) || lostResults.has(value) ||
    !fileDeleted && typeof value === 'string' && value.includes(':') && !byId.has(value) && sources.has(value.split(':')[0])
  const boundSource = (row: Row) => {
    const scene = text(row.canvasId) || canvasId
    const prefix = 'node:' + scene + ':'
    const id = text(row.id)
    let nodeId = text(row.nodeId)
    if (id.startsWith(prefix) && !(scene === canvasId ? sources : library?.sources.get(scene))?.has(nodeId)) nodeId = id.slice(prefix.length)
    return { scene, nodeId }
  }
  const localSource = (row: Row) => {
    const { scene, nodeId } = boundSource(row)
    return scene === canvasId ? sources.has(nodeId) : !!library?.sources.get(scene)?.has(nodeId)
  }
  const incoming = new Map<string, string[]>()
  const edges = snapshot.edges.filter(edge => {
    if (!incoming.has(edge.target)) incoming.set(edge.target, [])
    incoming.get(edge.target)!.push(edge.source)
    return !sources.has(edge.source)
  })
  const nodes = snapshot.nodes.map(original => {
    const node = fileDeleted ? removeFile(original, deleted) : original
    const meta: Row = { ...node.meta }
    const bindings = rows(meta.videoAssetBindings)
    const magic = rows(meta.magicReferenceBindings)
    const director = library ? [...rows(meta.directorReferenceBindings), ...rows(meta.crewReferenceRequests)] : []
    const removed = new Set<Row>()
    const detached = new Set<Row>()
    const changedBindings = new Map<Row, Row>()
    const preservedResults = new Map<string, string>()
    const removedIds = new Set<string>()
    const pinned = new Map<string, string>()
    const cardLink = (url: string) => {
      const card = parseDramaCardReference(url)
      return card && card.projectId === projectId && (owns(card.assetId) || removedIds.has(card.assetId) || deletedFinals.has(card.assetId))
    }
    const keys = new Set<string>()
    const retained = new Set<string>()
    const names = new Set<string>()
    const otherNames = new Set<string>()
    const remember = (remove: boolean, url: unknown, ...labels: unknown[]) => {
      const file = key(url)
      if (file) (remove ? keys : retained).add(file)
      for (const name of labels.map(text).filter(Boolean)) (remove ? names : otherNames).add(name.replace(/^@/, ''))
    }
    // A file remaining in the media browser can also be pasted independently. Never infer a card
    // relationship from a matching path alone, even when the same URL is a final in another scene.
    const rememberSource = (id: string) => {
      const source = byId.get(id)
      const url = source?.result?.url || library?.sources.get(canvasId)?.get(id)
      remember(sources.has(id), url, source?.title, source?.meta?.dramaDisplayName)
      if (sources.has(id) && !url) for (const file of files) keys.add(file)
    }
    for (const id of incoming.get(node.id) ?? []) rememberSource(id)
    const oldReferences = Array.isArray(node.references) ? node.references : undefined
    if (!fileDeleted) for (const ref of oldReferences ?? []) {
      if (!sourceRef(ref)) continue
      const [id, ...suffix] = sources.has(ref) ? [ref] : ref.split(':')
      if (!suffix.length) rememberSource(id)
      else {
        const history = byId.get(id)?.history
        const url = Array.isArray(history) ? history.find(item => item?.id === suffix.join(':'))?.url : undefined
        if (url && files.size && !deleted(url)) preservedResults.set(ref, url)
        remember(!preservedResults.has(ref), url)
      }
    }
    // Legacy director imports store their own asset IDs. Keep untouched tags when
    // another surviving binding uses the same name, even when it shares the file.
    const directorTags = new Set<string>()
    for (const row of director) {
      const id = text(row.assetId)
      const remove = family(id) || sources.has(id) || !!id && (incoming.get(node.id) ?? []).some(source =>
        sources.has(source) && byId.get(source)?.meta?.assetId === id)
      if (remove) {
        removed.add(row)
        if (row.tag) directorTags.add(text(row.tag))
      }
      remember(remove, row.url || library?.images.get(id), row.name, row.tag)
    }
    for (const row of [...bindings, ...magic]) {
      const url = text(row.imageUrl || row.url)
      const source = !row.canvasId || row.canvasId === canvasId ? byId.get(text(row.nodeId)) : undefined
      const chosen = url || source?.result?.url
      const version = [row.id, row.imageVersionId].find(id => family(id) && id !== assetId)
      const follows = row.referencePolicy !== 'pinned' && (row.referencePolicy === 'follow' || owns(row.followCardId) ||
        deletedFinals.has(text(row.followCardId)))
      const fixedOther = !fileDeleted && !follows && files.size && (chosen ? !deleted(chosen) && !cardLink(chosen) : version && !owns(version))
      const explicit = family(row.id) || owns(row.followCardId) || family(row.imageVersionId) || localSource(row) ||
        (row.canvasId === 'project-assets' && family(text(row.nodeId).replace(/^project-asset:/, ''))) || cardLink(url)
      const removedFinal = deletedFinals.has(text(row.id)) || deletedFinals.has(text(row.followCardId))
      const remove = fileDeleted ? deleted(url) || (!url && localSource(row)) ||
        removedFinal && (follows || !chosen && !row.imageVersionId) : !!explicit && !fixedOther
      if (remove) {
        removed.add(row)
        if (row.id) removedIds.add(text(row.id))
      } else if (fixedOther && localSource(row)) {
        // The category node is going away, but an explicitly selected historical file is still valid.
        if (magic.includes(row)) detached.add(row)
        else {
          const next = { ...row }
          delete next.nodeId
          delete next.canvasId
          changedBindings.set(row, next)
        }
      }
      if (!remove && url) {
        if ((family(row.id) && fixedOther || removedFinal) && !cardLink(url)) pinned.set(text(row.id), url)
        if (family(row.replacesCardId) || deletedFinals.has(text(row.replacesCardId))) {
          pinned.set(text(row.replacesCardId), url)
          const next = { ...(changedBindings.get(row) ?? row) }
          delete next.replacesCardId
          changedBindings.set(row, next)
        }
      }
      // Imported nodes can still store the canonical tag while the shot uses the card's display name.
      // Only take additional spellings from the explicitly bound node, never from a same-file neighbour.
      if (library && source) remember(remove, url, row.tag, row.name, source.meta?.dramaDisplayName, source.title)
      else remember(remove, url, row.tag, row.name)
      // Older imports stored just the card ID, without a file on the binding.
      if (!url && library) {
        const { scene, nodeId } = boundSource(row)
        const image = library.sources.get(scene)?.get(nodeId) || source?.result?.url ||
          library.images.get(text(row.imageVersionId)) || library.images.get(text(row.id)) ||
          library.images.get(text(row.followCardId)) || library.images.get(nodeId.replace(/^project-asset:/, ''))
        remember(remove, image)
      } else if (remove && !url && !fileDeleted) {
        if (localSource(row)) rememberSource(text(row.nodeId))
        else for (const file of files) keys.add(file)
      }
    }
    const dropUrl = (url: string) => !!cardLink(url) || fileDeleted && deleted(url) || keys.has(key(url)) && !retained.has(key(url))
    const dropRef = (value: string) => sourceRef(value) || dropUrl(value)

    // An occurrence's explicit owner outranks a shared URL. Re-index the surviving repeated chips.
    const ordinals = new Map<string, number>()
    const surviving = new Map<string, number>()
    const renumber = new Map<Row, number>()
    const labels = [...names].filter(name => !otherNames.has(name)).sort((a, b) => b.length - a.length)
    const ranges = labels.length && typeof node.prompt === 'string' ? videoReferenceListRanges(node.prompt) : []
    const prompt = typeof node.prompt !== 'string' ? node.prompt : node.prompt.replace(/@(?:\[asset:([^\]\r\n]+)\])?/gu, (marker, payload, index: number, full: string) => {
      const tail = full.slice(index + marker.length)
      if (!payload) {
        if (!labels.length || ranges.length && !ranges.some(range => index >= range.start && index < range.end)) return marker
        const label = labels.find(name => normalize(tail.slice(0, name.length)) === normalize(name) &&
          (!tail[name.length] || /[\s@，,。；;：:！？!?、]/u.test(tail[name.length])))
        return label ? '' : marker
      }
      const url = decodePromptMentionUrl(payload)
      const logical = parseDramaCardReference(url)
      const replacement = logical && cardLink(url) && pinned.get(logical.assetId)
      if (replacement) return encodeMention(replacement)
      const ordinal = ordinals.get(url) ?? 0
      ordinals.set(url, ordinal + 1)
      const owner = magic.find(row => row.url === url && row.ordinal === ordinal)
      if (!owner && !fileDeleted && magic.some(row => row.url === url && removed.has(row))) retained.add(key(url))
      if (owner ? !removed.has(owner) : !dropUrl(url)) {
        const next = surviving.get(url) ?? 0
        if (owner && ordinal !== next) renumber.set(owner, next)
        surviving.set(url, next + 1)
        return marker
      }
      const name = text(owner?.name || logical?.name)
      return name && !tail.trimStart().startsWith(name) ? name.replace(/^@/, '') : ''
    })
    const references = oldReferences?.map(value => preservedResults.get(value) ?? value).filter(value => !dropRef(value))
    const lostRefs = preservedResults.size > 0 || references?.length !== oldReferences?.length
    const contentJson = cleanValues(node.contentJson, dropUrl, true) as GenerationCanvasNode['contentJson']
    let changed = false
    for (const [field, value] of Object.entries(meta)) {
      let clean: unknown = value
      if (Array.isArray(value) && (field === 'videoAssetBindings' || field === 'magicReferenceBindings' ||
        library && (field === 'directorReferenceBindings' || field === 'crewReferenceRequests'))) {
        if (value.some(row => removed.has(row) || detached.has(row) || changedBindings.has(row) || renumber.has(row)))
          clean = value.filter(row => !removed.has(row) && !detached.has(row))
            .map(row => renumber.has(row) ? { ...row, ordinal: renumber.get(row) } : changedBindings.get(row) ?? row)
      } else if (field === 'directorReferenceTags' && directorTags.size && Array.isArray(value)) {
        const keep = value.filter(tag => !directorTags.has(tag) || otherNames.has(text(tag).replace(/^@/, '')))
        if (keep.length !== value.length) clean = keep
      } else if (field === 'magicReferencePendingChoices' && Array.isArray(value)) {
        const keep = value.filter(row => !row || !(localSource(row) || dropUrl(text(row.url)) || !row.nodeId && labels.includes(row.name)))
        if (keep.length !== value.length) clean = keep
      } else if (fileDeleted && field === 'dramaImageVersionId' && original.result && !node.result) {
        // A released category template can receive the next approved version in the same position.
        clean = undefined
      } else if (referenceFields.has(field) || field === 'archetypeInput') clean = cleanValues(value, dropRef)
      else if (fileDeleted) clean = cleanValues(value, deleted)
      if (clean === value) continue
      if (clean === undefined) delete meta[field]
      else meta[field] = clean
      changed = true
    }
    if (!changed && prompt === node.prompt && !lostRefs && contentJson === node.contentJson) return node
    return { ...node, ...(changed && { meta }), ...(prompt !== node.prompt && { prompt }), ...(lostRefs && { references }),
      ...(contentJson !== node.contentJson && { contentJson }) }
  })
  const groups = snapshot.groups?.map(group => {
    const inputLinks = group.inputLinks?.filter(link => !sources.has(link.sourceNodeId))
    return inputLinks?.length === group.inputLinks?.length ? group : { ...group, inputLinks }
  })
  const changedGroups = groups?.some((group, index) => group !== snapshot.groups[index])
  if (edges.length === snapshot.edges.length && !changedGroups && !nodes.some((node, i) => node !== snapshot.nodes[i])) return snapshot
  return { ...snapshot, nodes, ...(changedGroups && { groups }), ...(edges.length !== snapshot.edges.length && { edges }) }
}
