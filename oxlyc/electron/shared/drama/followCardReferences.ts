import { parseOxlycLocalAssetUrl } from '../oxlycLocalAssetUrl'
import { decodePromptMentionUrl, parseDramaCardReference } from './cardReference'
import type { DramaVideoAsset } from './videoAssetDirectory'
import { isPublishedSceneSource, recoverLegacySceneReferences } from './legacySceneReferences'
import { materialReferenceListRange, sceneAnchorLocations } from './sceneAnchorReference'
import { matchTemplateCard } from './templateReference'

type Row = Record<string, unknown>
type Node = {
  id: string
  kind?: string
  title?: string
  prompt?: string
  meta?: Row
  result?: unknown
  references?: readonly string[]
  status?: string
  locked?: boolean
}
type Edge = { source: string; target: string; mode?: string }
type Graph = { nodes: readonly Node[]; edges: readonly Edge[] }
type Card = Pick<DramaVideoAsset, 'id' | 'name' | 'imageUrl'> & { finalImageUrl?: string } & Partial<
    Pick<DramaVideoAsset, 'aliases' | 'sourceAssetId' | 'category' | 'imageVersionId' | 'roleNames' | 'canvasIds'>
  >
const record = (value: unknown): value is Row => !!value && typeof value === 'object' && !Array.isArray(value)
const rows = (value: unknown): Row[] => (Array.isArray(value) ? value.filter(record) : [])
const normalize = (name: string) => name.normalize('NFKC').trim().toLowerCase()
const marker = (url: string) => '@[asset:' + encodeURIComponent(url) + ']'
const imageUrl = (node?: Node) =>
  record(node?.result) && node.result.type === 'image' && typeof node.result.url === 'string'
    ? node.result.url
    : undefined
const editable = (node: Node) => !node.locked && !['running', 'queued', 'recoverable'].includes(node.status ?? '')

/** A legacy base binding stored only its ID and names. A physical file, version or user-selected node stays pinned. */
export function followsDramaCard(binding: Row) {
  if (
    typeof binding.id !== 'string' ||
    binding.id.includes(':image:') ||
    binding.id.startsWith('node:') ||
    binding.replacesCardId ||
    binding.referencePolicy === 'pinned' ||
    binding.imageVersionId
  )
    return false
  return binding.referencePolicy === 'follow' || (!binding.imageUrl && !binding.nodeId && !binding.canvasId)
}

function cardNames(card: Card) {
  const full = [card.name, ...(card.aliases ?? []), ...(card.roleNames ?? [])]
  // Earlier video imports retained a character's given name after the chip.
  const given =
    card.category === 'character'
      ? full.flatMap((name) => /^[A-Za-z][A-Za-z'-]+(?=\s+[A-Za-z])/u.exec(name)?.[0] ?? [])
      : []
  return [...full, ...given].map(normalize)
}

/** Only a complete caption in the reference block can recover a chip whose old library history no longer exists. */
function captionAfter(prompt: string, end: number, range: { start: number; end: number } | undefined) {
  if (!range || end <= range.start || end > range.end) return
  const caption = /^[ \t]+([^@<>;；，,。\r\n]+?)[ \t]*(?=[;；，,。\r\n<]|$)/u.exec(prompt.slice(end, range.end))
  return caption && normalize(caption[1])
}

/** In imports the first label can be a short tag and the second its original full caption.
 * Keep multiword names intact and never interpret arbitrary descriptive text as a second label. */
function referenceLabels(text: string, byName: ReadonlyMap<string, ReadonlySet<string>>) {
  if (!byName.has(normalize(text))) {
    for (const gap of text.matchAll(/[ \t\u3000]+/gu)) {
      const label = text.slice(0, gap.index)
      const caption = text.slice(gap.index + gap[0].length)
      const left = byName.get(normalize(label)), right = byName.get(normalize(caption))
      if (left?.size === 1 && right?.size === 1 && right.has([...left][0])) return { label, caption }
    }
  }
  return { label: text, caption: text }
}

/** Reconcile a snapshot from the current directory. Never substitute a file throughout a whole prompt or document. */
export function syncDramaCardReferences<S extends Graph>(
  projectId: string,
  canvasId: string,
  snapshot: S,
  cards: readonly Card[],
  editingNodeId?: string,
): S {
  return sync(projectId, canvasId, snapshot, cards, undefined, editingNodeId)
}

export function resolveFollowedCardMedia(
  projectId: string,
  canvasId: string,
  snapshot: Graph,
  cards: readonly Card[],
  nodeId: string,
) {
  const replacements = new Map<string, string>()
  const graph = sync(projectId, canvasId, snapshot, cards, { nodeId, replacements })
  const target = graph.nodes.find((row) => row.id === nodeId)
  return { prompt: target?.prompt ?? '', meta: target?.meta, replacements }
}

function sync<S extends Graph>(
  projectId: string,
  canvasId: string,
  snapshot: S,
  cards: readonly Card[],
  only?: { nodeId: string; replacements: Map<string, string> },
  editingNodeId?: string,
): S {
  if (!projectId || !cards.length || !snapshot.nodes?.length || !Array.isArray(snapshot.edges)) return snapshot
  const active = cards.filter((card) => !card.sourceAssetId && !card.id.includes(':image:'))
  const byId = new Map(
    active
      .filter(
        (card) =>
          card.finalImageUrl &&
          card.imageUrl === card.finalImageUrl &&
          parseOxlycLocalAssetUrl(card.finalImageUrl)?.projectId === projectId,
      )
      .map((card) => [card.id, card]),
  )
  const byName = new Map<string, Set<string>>()
  const sceneNames = new Map<string, Set<string>>()
  const fileOwners = new Map<string, Set<string>>()
  for (const card of cards) {
    if (!card.imageUrl) continue
    const owners = fileOwners.get(card.imageUrl) ?? new Set<string>()
    owners.add(card.sourceAssetId || card.id)
    fileOwners.set(card.imageUrl, owners)
  }
  for (const card of active)
    for (const name of cardNames(card)) {
      const ids = byName.get(name) ?? new Set<string>()
      ids.add(card.id)
      byName.set(name, ids)
      if (card.canvasIds?.includes(canvasId)) {
        const local = sceneNames.get(name) ?? new Set<string>()
        local.add(card.id)
        sceneNames.set(name, local)
      }
    }
  const scopedNames = sceneNames.size ? new Map([...byName, ...sceneNames]) : byName
  const sources = new Map(snapshot.nodes.map((node) => [node.id, node]))
  const templateCards = new Map<string, Card | undefined>()
  function templateCard(source: Node) {
    if (!templateCards.has(source.id))
      templateCards.set(source.id, matchTemplateCard(source, active, projectId, canvasId))
    return templateCards.get(source.id)
  }
  const edgesTo = new Map<string, Edge[]>()
  const edgesFrom = new Map<string, Edge[]>()
  for (const edge of snapshot.edges) {
    const incoming = edgesTo.get(edge.target) ?? [],
      outgoing = edgesFrom.get(edge.source) ?? []
    incoming.push(edge)
    outgoing.push(edge)
    edgesTo.set(edge.target, incoming)
    edgesFrom.set(edge.source, outgoing)
  }
  const changes = new Map<string, Node>()
  const edgeChanges = new Map<Edge, string>()
  const extraNodes: Node[] = []
  function updateConnectedSource(source: Node, sourceEdge: Edge, card: Card, next: string, url: string) {
    const staleLabel =
      source?.meta?.dramaFollowCardId === card.id &&
      (source.title !== card.name ||
        JSON.stringify(source.meta?.referenceAliases ?? []) !== JSON.stringify(card.aliases ?? []))
    if (next !== url || staleLabel) {
      // An explicit version or manual edge sharing this source still needs the original file.
      const exclusive =
        source.meta?.dramaFollowCardId === card.id && (next === url || edgesFrom.get(source.id)?.length === 1)
      let material = exclusive
        ? source
        : [...sources.values()]
            .map((item) => changes.get(item.id) ?? item)
            .find((item) => item.meta?.dramaFollowCardId === card.id && imageUrl(item) === next)
      if (!material) {
        let id = source.id + '-following',
          suffix = 1
        while (sources.has(id)) id = source.id + '-following-' + ++suffix
        material = { ...source, id }
        extraNodes.push(material)
        sources.set(id, material)
      }
      const result = record(material.result) ? material.result : {}
      const title = card.name
      const finalVersion = cards.find(
        (row) => (row.sourceAssetId ?? row.id) === card.id && row.imageUrl === next,
      )?.imageVersionId
      changes.set(material.id, {
        ...material,
        title,
        meta: {
          ...material.meta,
          dramaAssetId: card.id,
          assetId: card.id,
          dramaDisplayName: card.name,
          dramaFollowCardId: card.id,
          dramaImageVersionId: finalVersion,
          referenceTag: '@' + title,
          referenceAliases: card.aliases ?? [],
        },
        result:
          next === url
            ? result
            : {
                type: 'image',
                id: finalVersion ?? card.id,
                url: next,
                thumbnailUrl: next,
                assetName: title,
                createdAt: result.createdAt,
              },
      })
      if (material.id !== source.id) edgeChanges.set(sourceEdge, material.id)
      return material.id
    }
    return source.id
  }

  for (const node of snapshot.nodes) {
    if (
      node.id === editingNodeId ||
      (only && only.nodeId !== node.id) ||
      node.kind !== 'video' ||
      (!only && !editable(node)) ||
      !node.prompt
    )
      continue
    const incoming = edgesTo.get(node.id) ?? []
    const rawBindings = rows(node.meta?.videoAssetBindings),
      rawMagic = rows(node.meta?.magicReferenceBindings)
    const { bindings, magic, anchors } = recoverLegacySceneReferences({
      projectId,
      canvasId,
      prompt: node.prompt,
      bindings: rawBindings,
      magic: rawMagic,
      sources,
      incoming,
      cards: byId,
      fileOwners,
      pending: rows(node.meta?.magicReferencePendingChoices),
    })
    const recovered = bindings !== rawBindings || magic !== rawMagic
    const followed = bindings.filter((binding) => followsDramaCard(binding) && byId.has(String(binding.id)))
    // A batch import can bind a shot before the library is populated. Its empty node is
    // not a file selection. Only upgrade a surviving declaration, never an existing chip.
    const templates = new Map<Row, Card>()
    for (const binding of bindings) {
      if (
        binding.canvasId !== canvasId || typeof binding.nodeId !== 'string' ||
        binding.referencePolicy === 'pinned' || binding.imageUrl || binding.imageVersionId || binding.replacesCardId ||
        incoming.some(edge => edge.source === binding.nodeId) || magic.some(item => item.nodeId === binding.nodeId)
      ) continue
      const source = sources.get(binding.nodeId)
      if (!source || source.id === editingNodeId || source.meta?.assetId !== binding.id) continue
      const card = templateCard(source)
      if (!card) continue
      const names = [card.name, ...(card.aliases ?? [])].map(normalize)
      if (![binding.name, binding.tag].every(name => typeof name === 'string' && names.includes(normalize(name)))) continue
      if (bindings.some(other => other !== binding && [other.name, other.tag].some(
        name => typeof name === 'string' && names.includes(normalize(name))))) continue
      templates.set(binding, card)
    }
    if (!followed.length && !recovered && !templates.size) continue
    const ordinals = new Map<string, number>(),
      nextOrdinals = new Map<string, number>()
    const destinations = new Map<string, Set<string>>()
    const newMagic = new Map<Row, Row>(),
      newBindings = new Map<Row, Row>()
    const matchingCaption = (binding: Row, caption: string) => {
      const ids = scopedNames.get(caption)
      return ids
        ? ids.size === 1 && ids.has(String(binding.id))
        : [binding.tag, binding.name].some((value) => typeof value === 'string' && normalize(value) === caption)
    }
    // Explicit selections and pending local images take precedence over inferred captions, including legacy aliases.
    const hasOverride = (card: Card, url?: string, label?: string, replacing?: Row) =>
      bindings.some(
        (binding) =>
          binding !== replacing &&
          !followsDramaCard(binding) &&
          (binding.id === card.id ||
            binding.replacesCardId === card.id ||
            (!!url && binding.imageUrl === url) ||
            (!!label &&
              [binding.tag, binding.name].some(
                (name) => typeof name === 'string' && normalize(name) === normalize(label),
              ))),
      )
    const localNameReserved = (card: Card, name: string, baseScene = false, templateId?: unknown) => {
      const labels = new Set([normalize(name), ...cardNames(card)])
      const pending = rows(node.meta?.magicReferencePendingChoices)
      if (pending.some((choice) => typeof choice.name === 'string' && labels.has(normalize(choice.name))))
        return true
      return snapshot.nodes.some((candidate) => {
        if (
          baseScene &&
          isPublishedSceneSource(projectId, candidate, card) &&
          !incoming.some((edge) => edge.source === candidate.id)
        )
          return false
        if (
          candidate.id === node.id ||
          candidate.id === templateId ||
          !candidate.title ||
          !labels.has(normalize(candidate.title)) ||
          candidate.meta?.projectReferenceProxy ||
          candidate.meta?.dramaFollowCardId === card.id ||
          candidate.meta?.classificationMirrorOf
        )
          return false
        if (
          !['image', 'asset', 'scene', 'character', 'keyframe'].includes(candidate.kind ?? '') &&
          !imageUrl(candidate)
        )
          return false
        return imageUrl(candidate) !== card.finalImageUrl
      })
    }
    const original = node.prompt,
      block = materialReferenceListRange(original)
    const insertedChips = new Set<number>()
    let addedChars = 0
    const namedEntries = [...anchors].flatMap(([start, anchor]) =>
      anchor.url ? [] : [{ start, end: anchor.end, label: anchor.name, caption: anchor.name, scene: true }],
    )
    if (block) {
      const line = /^([ \t]*(?:[-*+][ \t]+)?)@([^@[<>；;，,。\r\n]+?)(?=[ \t]*(?:[；;，,。<]|\r?$))/gmu
      for (const match of original.slice(block.start, block.end).matchAll(line)) {
        const start = block.start + match.index + match[1].length
        namedEntries.push({ start, end: start + 1 + match[2].length, ...referenceLabels(match[2], scopedNames), scene: false })
      }
    }
    let cursor = 0,
      expanded = ''
    const unused = new Set(bindings.filter((row) => !rawBindings.includes(row) && !row.nodeId))
    for (const entry of namedEntries.sort((a, b) => a.start - b.start)) {
      const name = normalize(entry.label)
      const matches = bindings.filter((binding) => matchingCaption(templates.get(binding) ?? binding, name))
      if (matches.length !== 1) continue
      const binding = matches[0], template = templates.get(binding)
      const card = template ?? (followed.includes(binding) ? byId.get(String(binding.id)) : undefined)
      if (!card || (entry.scene && card.category && card.category !== 'scene')) continue
      if (hasOverride(card, undefined, name, template && binding) ||
          localNameReserved(card, name, entry.scene, template && binding.nodeId)) continue
      if (template) {
        const updated: Row = { ...binding, id: card.id, name: card.name, tag: entry.label,
          imageUrl: card.finalImageUrl, referencePolicy: 'follow' }
        delete updated.nodeId
        delete updated.canvasId
        newBindings.set(binding, updated)
      }
      const replacement = marker(card.finalImageUrl!) + ' ' + entry.caption
      insertedChips.add(entry.start + addedChars)
      addedChars += replacement.length - (entry.end - entry.start)
      expanded += original.slice(cursor, entry.start) + replacement
      cursor = entry.end
      unused.delete(matches[0])
    }
    expanded += original.slice(cursor)
    const range = materialReferenceListRange(expanded)
    const expandedAnchors = expanded === original ? anchors : sceneAnchorLocations(expanded)
    const prompt = expanded.replace(
      /@\[asset:([^\]\r\n]+)\]/gu,
      (chip: string, payload: string, offset: number) => {
        const url = decodePromptMentionUrl(payload),
          ordinal = ordinals.get(url) ?? 0
        // Expanding a name creates an extra chip; existing file pins are indexed against the original prompt.
        const inserted = insertedChips.has(offset)
        if (!inserted) ordinals.set(url, ordinal + 1)
        const saved = inserted ? undefined : magic.find((row) => row.url === url && row.ordinal === ordinal)
        const finish = (next: string, source?: string) => {
          const urls = destinations.get(url) ?? new Set<string>()
          urls.add(next)
          destinations.set(url, urls)
          const index = nextOrdinals.get(next) ?? 0
          nextOrdinals.set(next, index + 1)
          if (saved && (next !== url || index !== ordinal || (source && source !== saved.nodeId))) {
            const updated: Row = { ...saved, url: next, ordinal: index }
            if (source) updated.nodeId = source
            newMagic.set(saved, updated)
          }
          return next === url ? chip : marker(next)
        }
        const logical = parseDramaCardReference(url)
        const owned = parseOxlycLocalAssetUrl(url)
        if (
          logical
            ? logical.projectId !== projectId || logical.assetId.includes(':image:')
            : owned?.projectId !== projectId || !/^\.oxlyc\/drama-media\//u.test(owned.relativePath)
        )
          return finish(url)
        const anchor = expandedAnchors.get(offset)
        const caption = anchor ? normalize(anchor.name) : captionAfter(expanded, offset + chip.length, range)
        if (saved?.referencePolicy === 'pinned') return finish(url)
        const match = followed.filter((binding) => {
          if (logical) return logical.assetId === binding.id
          // Explicit modern metadata binds a particular occurrence to the card, even outside the import template.
          if (saved && saved.followCardId === binding.id && saved.referencePolicy === 'follow') return true
          if (anchor && (binding.referencePolicy !== 'follow' || binding.imageUrl !== url)) return false
          if (!caption || (saved && saved.referencePolicy !== 'follow')) return false
          return matchingCaption(binding, caption)
        })
        if (match.length !== 1) return finish(url)
        const binding = match[0],
          card = byId.get(String(binding.id))!,
          next = card.finalImageUrl!
        if (hasOverride(card, url, caption || logical?.name) || (logical && localNameReserved(card, logical.name)))
          return finish(url)
        const owners = fileOwners.get(url)
        if (!logical && owners && !owners.has(card.id)) return finish(url)
        const sourceEdge =
          saved && saved.canvasId === canvasId ? incoming.find((edge) => edge.source === saved.nodeId) : undefined
        const source = sourceEdge && sources.get(sourceEdge.source)
        const connected = incoming.filter((edge) => imageUrl(sources.get(edge.source)) === url)
        if (!logical && connected.some((edge) => edge !== sourceEdge)) return finish(url)
        if (
          source &&
          (source.id === editingNodeId ||
            (!only && !editable(source)) ||
            source.meta?.canvasTitleOverride ||
            imageUrl(source) !== url ||
            (source.meta?.dramaAssetId ?? source.meta?.assetId) !== card.id)
        )
          return finish(url)
        const sourceId =
          source && sourceEdge ? updateConnectedSource(source, sourceEdge, card, next, url) : undefined
        if (
          binding.referencePolicy !== 'follow' ||
          binding.name !== card.name ||
          (binding.imageUrl && binding.imageUrl !== next) ||
          (sourceId && binding.nodeId !== sourceId)
        ) {
          const updated: Row = { ...binding, name: card.name, referencePolicy: 'follow' }
          if (binding.imageUrl) updated.imageUrl = next
          if (sourceId) {
            updated.nodeId = sourceId
            updated.canvasId = canvasId
          }
          newBindings.set(binding, updated)
        }
        return finish(next, sourceId)
      },
    )
    const replacements = only?.replacements ?? new Map<string, string>()
    for (const [url, targets] of destinations) {
      if (
        targets.size === 1 &&
        !targets.has(url) &&
        ![node.meta?.firstFrameUrl, node.meta?.lastFrameUrl].includes(url) &&
        !bindings.some((row) => !followsDramaCard(row) && row.imageUrl === url)
      )
        replacements.set(url, [...targets][0])
    }
    const slotChanges: Row = {}
    for (const key of ['referenceImageUrls', 'referenceImages', 'orderedReferenceImages']) {
      const list = node.meta?.[key]
      if (Array.isArray(list) && list.some((url) => replacements.has(url)))
        slotChanges[key] = list.map((url) => replacements.get(url) ?? url)
    }
    const retained = bindings.filter((row) => !unused.has(row))
    const bindingsChanged =
      retained.length !== rawBindings.length || retained.some((row, index) => row !== rawBindings[index])
    if (prompt !== node.prompt || newMagic.size || newBindings.size || bindingsChanged || magic !== rawMagic) {
      const meta = { ...node.meta, ...slotChanges }
      if (bindingsChanged) meta.videoAssetBindings = retained
      if (magic !== rawMagic) meta.magicReferenceBindings = magic
      if (Array.isArray(meta.magicReferenceBindings) && newMagic.size)
        meta.magicReferenceBindings = meta.magicReferenceBindings.map((row) => newMagic.get(row) ?? row)
      if (Array.isArray(meta.videoAssetBindings) && newBindings.size)
        meta.videoAssetBindings = meta.videoAssetBindings.map((row) => newBindings.get(row) ?? row)
      const updated = { ...node, prompt, meta }
      if (node.references?.some((url) => replacements.has(url)))
        updated.references = node.references.map((url) => replacements.get(url) ?? url)
      changes.set(node.id, updated)
    }
  }
  if (!changes.size) return snapshot
  return {
    ...snapshot,
    nodes: [...snapshot.nodes, ...extraNodes].map((node) => changes.get(node.id) ?? node),
    edges: edgeChanges.size
      ? snapshot.edges.map((edge) => (edgeChanges.has(edge) ? { ...edge, source: edgeChanges.get(edge)! } : edge))
      : snapshot.edges,
  }
}
