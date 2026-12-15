import { repeatedAssetCaption } from '../assetReferenceName'
import { parseOxlycLocalAssetUrl } from '../oxlycLocalAssetUrl'
import { decodePromptMentionUrl, parseDramaCardReference } from './cardReference'
import { materialReferenceListRange, sceneAnchorLocations } from './sceneAnchorReference'
import type { DramaVideoAsset } from './videoAssetDirectory'

type Row = Record<string, unknown>
type SceneNode = { id: string; kind?: string; title?: string; meta?: Row; result?: unknown }
type SceneCard = Pick<DramaVideoAsset, 'id' | 'name' | 'imageUrl'> &
  Partial<Pick<DramaVideoAsset, 'aliases' | 'category' | 'sourceAssetId'>>
const normalized = (text: string) => text.normalize('NFKC').trim().toLowerCase()
const named = (card: SceneCard, name: unknown) =>
  typeof name === 'string' &&
  [card.name, ...(card.aliases ?? [])].some((label) => normalized(label) === normalized(name))

/** The legacy library linker created this synthetic ID; uploads and manually placed library versions have different origin metadata. */
export function isPublishedSceneSource(projectId: string, source: SceneNode, card: SceneCard, url?: string) {
  const meta = source.meta
  const result = source.result as { id?: string; type?: string; url?: string; createdAt?: number } | undefined
  const picture = result?.url
  if (!picture || !meta || card.category !== 'scene' || source.kind !== 'asset') return false
  if (
    meta.source ||
    meta.workspaceRelativePath ||
    meta.referencedNodeId ||
    meta.canvasTitleOverride ||
    meta.projectReferenceProxy ||
    meta.referencePolicy === 'pinned'
  )
    return false
  if (
    !named(card, source.title) ||
    !named(card, meta.dramaDisplayName) ||
    meta.dramaAssetId !== card.id ||
    meta.assetId !== card.id ||
    meta.assetType !== 'scene'
  )
    return false
  if (result.type !== 'image' || result.id !== 'drama-video:' + card.id || result.createdAt !== 0) return false
  if (url && picture !== url) return false
  const local = parseOxlycLocalAssetUrl(picture)
  if (!local || local.projectId !== projectId || !/^\.oxlyc\/drama-media\//u.test(local.relativePath)) return false
  const prefix = card.id + ':image:'
  return (
    meta.dramaImageVersionId === prefix + encodeURIComponent(local.relativePath) ||
    meta.dramaImageVersionId === prefix + encodeURIComponent(picture)
  )
}

/** Recover only surviving ordinary-name declarations. A deleted reference/edge is never recreated from its cached source. */
export function recoverLegacySceneReferences({
  projectId,
  canvasId,
  prompt,
  bindings,
  magic,
  sources,
  incoming,
  cards,
  fileOwners,
  pending,
}: {
  projectId: string
  canvasId: string
  prompt: string
  bindings: Row[]
  magic: Row[]
  sources: ReadonlyMap<string, SceneNode>
  incoming: readonly { source: string; mode?: string }[]
  cards: ReadonlyMap<string, SceneCard>
  fileOwners: ReadonlyMap<string, ReadonlySet<string>>
  pending: Row[]
}) {
  const anchors = sceneAnchorLocations(prompt)
  if (!anchors.size && !magic.length) return { anchors, bindings, magic }
  const block = materialReferenceListRange(prompt)
  const chips = new Map<string, number[]>()
  const logicalIds = new Set<string>()
  for (const match of prompt.matchAll(/@\[asset:([^\]\r\n]+)\]/gu)) {
    const url = decodePromptMentionUrl(match[1])
    const offsets = chips.get(url) ?? []
    offsets.push(match.index)
    chips.set(url, offsets)
    const logical = parseDramaCardReference(url)
    if (logical?.projectId === projectId) logicalIds.add(logical.assetId)
  }
  const updatedCardBindings = new Map<Row, Row>()
  const newCardBindings: Row[] = []
  const obsoleteCardBindings = new Set<Row>()
  const updatedOccurrences = new Map<Row, Row>()
  const obsoleteOccurrences = new Set<Row>()
  const cardsNamed = (name: string) =>
    [...cards.values()].filter((card) => card.category === 'scene' && named(card, name))

  for (const occurrence of magic) {
    if (
      occurrence.referencePolicy ||
      occurrence.followCardId ||
      occurrence.addedName !== true ||
      occurrence.canvasId !== canvasId ||
      typeof occurrence.nodeId !== 'string' ||
      typeof occurrence.url !== 'string' ||
      typeof occurrence.name !== 'string' ||
      !Number.isInteger(occurrence.ordinal)
    )
      continue
    const source = sources.get(occurrence.nodeId)
    const card = source && cards.get(String(source.meta?.dramaAssetId))
    if (
      !source ||
      !card ||
      !named(card, occurrence.name) ||
      !isPublishedSceneSource(projectId, source, card, occurrence.url)
    )
      continue
    const owners = fileOwners.get(occurrence.url)
    if (owners && (owners.size !== 1 || !owners.has(card.id))) continue
    const family = bindings.filter(
      (row) =>
        row.id === card.id ||
        row.replacesCardId === card.id ||
        (typeof row.id === 'string' && row.id.startsWith(card.id + ':image:')),
    )
    const originalCardBinding = family.find(
      (row) =>
        row.id === card.id &&
        !row.referencePolicy &&
        !row.replacesCardId &&
        !row.imageVersionId &&
        named(card, row.tag) &&
        named(card, row.name) &&
        row.nodeId === source.id &&
        row.canvasId === canvasId &&
        row.imageUrl === occurrence.url,
    )
    if (family.length && (family.length !== 1 || !originalCardBinding)) continue
    const offset = chips.get(occurrence.url)?.[Number(occurrence.ordinal)]
    const edges = incoming.filter((edge) => edge.source === source.id)
    const connected = edges.length > 0
    if (offset === undefined) {
      if (!connected && !logicalIds.has(card.id)) {
        obsoleteOccurrences.add(occurrence)
        if (originalCardBinding) obsoleteCardBindings.add(originalCardBinding)
      }
      continue
    }
    if (
      !connected ||
      edges.length !== 1 ||
      edges.some((edge) => edge.mode === 'first_frame' || edge.mode === 'last_frame') ||
      pending.some((row) => named(card, row.name))
    )
      continue
    const anchor = anchors.get(offset)
    const end = prompt.indexOf(']', offset) + 1
    const inList =
      block &&
      offset >= block.start &&
      end <= block.end &&
      repeatedAssetCaption(prompt.slice(end, block.end), occurrence.name)
    if (!((anchor?.url === occurrence.url && named(card, anchor.name)) || (originalCardBinding && inList)))
      continue
    if (
      cardsNamed(occurrence.name).length !== 1 ||
      bindings.some(
        (row) =>
          row !== originalCardBinding &&
          (row.imageUrl === occurrence.url || row.tag === occurrence.name || row.name === occurrence.name),
      )
    )
      continue
    const binding = {
      ...originalCardBinding,
      id: card.id,
      name: card.name,
      tag: occurrence.name,
      referencePolicy: 'follow',
      imageUrl: occurrence.url,
      nodeId: source.id,
      canvasId,
    }
    if (originalCardBinding) updatedCardBindings.set(originalCardBinding, binding)
    else newCardBindings.push(binding)
    updatedOccurrences.set(occurrence, { ...occurrence, referencePolicy: 'follow', followCardId: card.id })
  }

  // A freshly authored “@场景名\u3000场景总图” declares the base card. A physical chip without provenance remains a file selection.
  for (const anchor of anchors.values()) {
    if (anchor.url) continue
    const [card, ...alternatives] = cardsNamed(anchor.name)
    if (
      !card ||
      alternatives.length ||
      [...bindings, ...newCardBindings].some(
        (row) =>
          row.id === card.id ||
          row.replacesCardId === card.id ||
          row.tag === anchor.name ||
          row.name === anchor.name,
      )
    )
      continue
    newCardBindings.push({
      id: card.id,
      name: card.name,
      tag: anchor.name,
      referencePolicy: 'follow',
      imageUrl: card.imageUrl,
    })
  }
  return {
    anchors,
    bindings:
      updatedCardBindings.size || obsoleteCardBindings.size || newCardBindings.length
        ? [
            ...bindings
              .filter((row) => !obsoleteCardBindings.has(row))
              .map((row) => updatedCardBindings.get(row) ?? row),
            ...newCardBindings,
          ]
        : bindings,
    magic:
      updatedOccurrences.size || obsoleteOccurrences.size
        ? magic.filter((row) => !obsoleteOccurrences.has(row)).map((row) => updatedOccurrences.get(row) ?? row)
        : magic,
  }
}
