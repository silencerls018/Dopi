import type { DramaVideoAsset } from '../../../electron/shared/drama/videoAssetDirectory'
import { createDramaVideoLookup } from '../../../electron/shared/drama/videoReferenceLookup'
import { matchTemplateCard } from '../../../electron/shared/drama/templateReference'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useProjectCanvasStore } from './projectCanvasStore'
import { isAssetCategory } from '../assets/categorySource'

export type VideoCatalogAsset = Omit<DramaVideoAsset, 'category'> & {
  category: DramaVideoAsset['category'] | 'audio' | 'image'
  nodeId?: string
  libraryCard?: true
  /** Original library usages, independent of where a copy of the image was placed. */
  roleCard?: DramaVideoAsset
  /** Retain the empty node's own identity for old bindings and explicit selections. */
  templateCard?: DramaVideoAsset
}

/** Library canvasIds describe scene usage. Only materialized nodes have an owning canvas. */
export function isCanvasVideoAsset(asset: VideoCatalogAsset, canvasId: string): boolean {
  return !!asset.nodeId && asset.canvasIds[0] === canvasId
}

type SceneNodes = { id: string; name: string; nodes: readonly GenerationCanvasNode[] }
const clean = (value: unknown) => typeof value === 'string' ? value.trim() : ''
const unique = (values: string[]) => [...new Set(values.filter(Boolean))]
const normalized = (name: string) => name.trim().normalize('NFKC').toLowerCase()

/** A bare ordinal is a scene only when it is the entire label. Never infer one from a shot number or duration. */
export function videoSceneNumber(text: string): string | undefined {
  const name = normalized(text)
  const qualified = /^第\s*(\d+)\s*集\s*第?\s*(\d+)\s*场/.exec(name)
  const number = qualified ? qualified[1] + '-' + qualified[2] :
    /^(?:sc(?:ene)?|场次)\s*(\d+(?:-\d+)?[a-z]?)(?=$|[\s·|:、，])/.exec(name)?.[1] ??
    /^第\s*(\d+(?:-\d+)?[a-z]?)\s*场/.exec(name)?.[1] ??
    /^(\d+-\d+)(?=$|\s*[·|:])/.exec(name)?.[1] ??
    /^(\d+)$/.exec(name)?.[1] ??
    // A suffix identifies a split scene such as "12A 康复中心". A bare "24s" denotes a duration.
    /^(?!\d+s\b)(\d+[a-z])(?=$|[\s·|:、，])/.exec(name)?.[1]
  return number?.replace(/\b0+(?=\d)/g, '')
}

function sceneKey(s: string) {
  return videoSceneNumber(s) ?? normalized(s)
}

export function videoSceneMatchRank(scene: string, assetSceneIds: readonly string[]): number {
  if (!scene.trim()) return 0
  const sought = sceneKey(scene)
  if (assetSceneIds.some(id => sceneKey(id) === sought)) return 3
  const target = videoSceneNumber(scene)
  if (!target) return 0
  const numbers = assetSceneIds.map(videoSceneNumber).filter((id): id is string => !!id)
  if (!target.includes('-')) return numbers.some(id => id.split('-')[1] === target) ? 2 : 0
  const [episode, ordinal] = target.split('-')
  if (!numbers.includes(ordinal)) return 0
  const qualified = numbers.filter(id => id.includes('-'))
  // A mapped SC03 on the 2-3 canvas cannot stand in for 1-3.
  if (qualified.some(id => id.split('-')[1] === ordinal) ||
    qualified.length && !qualified.some(id => id.split('-')[0] === episode)) return 0
  return 2
}

export type SceneCharacterLooks = ReadonlyMap<string, ReadonlySet<string>> & {
  /** Approved IDs for a bare role on a known scene. Empty means wait, absent means ordinary matching. */
  scopedRoles?: ReadonlyMap<string, ReadonlySet<string>>
  otherStates?: ReadonlyMap<string, ReadonlySet<string>>
  /** Keep cards without files visible to name resolution, including after a final is withdrawn. */
  libraryByName?: ReadonlyMap<string, readonly DramaVideoAsset[]>
  unavailableNames?: readonly string[]
}

/** A scoped state overrides only its siblings. Do not override an unrelated node with the same title. */
function withManualStates(choices: Map<string, Set<string>>, cards: readonly DramaVideoAsset[], canvasId: string, canvasName: string): SceneCharacterLooks {
  const families = new Map<string, Map<string, DramaVideoAsset>>()
  const ambiguous = new Set<string>()
  for (const card of cards) {
    if (card.sourceAssetId || !card.stateFamily?.name) continue
    const { id, name } = card.stateFamily
    const family = families.get(name) ?? new Map<string, DramaVideoAsset>()
    if (family.size && family.values().next().value?.stateFamily?.id !== id) ambiguous.add(name)
    family.set(card.id, card)
    families.set(name, family)
  }
  const otherStates = new Map<string, Set<string>>()
  for (const [name, group] of families) {
    if (ambiguous.has(name) || [...(choices.get(name) ?? [])].some(id => !group.has(id))) continue
    let highest = 0
    const selected = new Set<string>()
    for (const card of group.values()) {
      const unmapped = card.sceneIds.filter(id => !card.sceneCanvases?.[id])
      const match = card.canvasIds.includes(canvasId) ? 4 : videoSceneMatchRank(canvasName, unmapped)
      // A user can assign a new version to a scene already present in the original breakdown.
      // Unassigned originals remain a fallback, never borrow a later scene's manual state.
      const rank = match ? match * 2 + Number(card.stateFamily?.manual) :
        !card.sceneIds.length && !card.stateFamily?.manual ? 1 : 0
      if (!rank || rank < highest) continue
      if (rank > highest) { selected.clear(); highest = rank }
      selected.add(card.id)
    }
    if (!highest && ![...group.values()].some(card => card.sceneIds.length)) continue
    choices.set(name, selected)
    otherStates.set(normalized(name), new Set([...group.keys()].filter(id => !selected.has(id))))
  }
  return otherStates.size ? Object.assign(choices, { otherStates }) : choices
}

/** Even an unfinished scene look takes precedence over approved looks from other scenes. */
export function sceneCharacterLooks(cards: readonly DramaVideoAsset[], canvasId: string, canvasName: string): SceneCharacterLooks {
  const choices = new Map<string, Set<string>>()
  const libraryByName = new Map<string, DramaVideoAsset[]>()
  const unavailableNames = new Set<string>()
  for (const card of cards) {
    if (card.sourceAssetId) continue
    if (!card.imageUrl) for (const label of [card.name, ...card.aliases]) unavailableNames.add(label)
    for (const name of new Set([card.name, ...card.aliases, ...(card.roleNames ?? [])].map(normalized))) {
      if (!name || (card.candidateOnly && name.startsWith(normalized(card.name) + '-') && /-\d+$/.test(name))) continue
      const group = libraryByName.get(name)
      if (group) group.push(card)
      else libraryByName.set(name, [card])
    }
  }
  if (libraryByName.size) Object.assign(choices, { libraryByName, unavailableNames: [...unavailableNames] })
  if (!videoSceneNumber(canvasName) && !cards.some(card => card.canvasIds.includes(canvasId) || card.sceneIds.includes(canvasName))) return choices
  const ranks = new Map<string, number>()
  for (const card of cards) {
    if (card.category !== 'character' || card.sourceAssetId || !card.sceneIds.length) continue
    const unmapped = card.sceneIds.filter(id => !card.sceneCanvases?.[id])
    const rank = card.canvasIds.includes(canvasId) ? 4 : videoSceneMatchRank(canvasName, unmapped)
    const approved = !!card.finalImageUrl && card.finalImageUrl === card.imageUrl
    for (const name of card.roleNames ?? []) {
      const best = ranks.get(name) ?? -1
      if (rank < best) continue
      if (rank > best) { ranks.set(name, rank); choices.set(name, new Set()) }
      if (rank > 0 || approved) choices.get(name)!.add(card.id)
    }
  }
  // A look with no scene assignment remains a choice alongside other scenes' finals.
  // Leave roles with no scoped looks at all to ordinary name matching.
  for (const card of cards) {
    if (card.category !== 'character' || card.sourceAssetId || card.sceneIds.length || !card.imageUrl) continue
    for (const name of card.roleNames ?? []) {
      if (ranks.get(name) === 0) choices.get(name)!.add(card.id)
    }
  }
  const looks = withManualStates(choices, cards, canvasId, canvasName)
  const scopedRoles = new Map<string, Set<string>>()
  for (const [name, rank] of ranks) {
    const key = normalized(name)
    const group = libraryByName.get(key) ?? []
    // Old directories exposing just an image URL have no approval data. Keep their local lookup.
    if (!group.some(card => card.category === 'character' && (!card.imageUrl || card.finalImageUrl ||
      card.finalDemoted || card.candidateOnly || card.videoProvisional))) continue
    const approved = scopedRoles.get(key) ?? new Set<string>()
    scopedRoles.set(key, approved)
    // The ordinary @ picker may suggest another scene. Never bind those suggestions in the background.
    if (!rank) continue
    const selected = looks.get(name)
    for (const card of group) {
      if (selected?.has(card.id) && card.finalImageUrl && card.imageUrl === card.finalImageUrl) approved.add(card.id)
    }
  }
  return scopedRoles.size ? Object.assign(looks, { scopedRoles }) : looks
}

function categoryOf(node: GenerationCanvasNode): VideoCatalogAsset['category'] | undefined {
  if (node.kind === 'audio' || node.kind === 'asset' && node.result?.type === 'audio') return 'audio'
  if (!['image', 'asset', 'character', 'scene', 'panorama', 'scene3d', 'model3d'].includes(node.kind) ||
    (node.result && ['video', 'audio', 'text'].includes(node.result.type))) return
  const tag = node.meta?.visualTag ?? node.meta?.assetType
  if (tag === 'character' || tag === 'scene' || tag === 'prop') return tag
  if (node.kind === 'character' || node.categoryId === 'cast') return 'character'
  if (node.kind === 'scene' || node.kind === 'panorama' || node.kind === 'scene3d' || node.kind === 'model3d' || node.categoryId === 'scene') return 'scene'
  if (node.categoryId === 'prop') return 'prop'
  if (node.kind === 'image' || node.kind === 'asset' || node.result?.type === 'image' || node.meta?.assetId || node.meta?.dramaAssetId) return 'image'
}

/** A renamed node covers its own scene. A published card keeps its name in scenes without a node. */
export function mergeVideoAssetCatalog(cards: readonly DramaVideoAsset[], canvases: readonly SceneNodes[], projectId = ''): VideoCatalogAsset[] {
  const resolveVersion = createDramaVideoLookup(cards)
  const scenesByCanvas = new Map<string, Set<string>>()
  for (const card of cards) {
    const mappings = Object.entries(card.sceneCanvases ?? {})
    if (!mappings.length && card.sceneIds.length === 1 && card.canvasIds.length === 1) mappings.push([card.sceneIds[0], card.canvasIds[0]])
    for (const [scene, canvas] of mappings) {
      if (!scenesByCanvas.has(canvas)) scenesByCanvas.set(canvas, new Set())
      scenesByCanvas.get(canvas)!.add(scene)
    }
  }
  const rows: VideoCatalogAsset[] = []
  const local = new Map<string, VideoCatalogAsset[]>()
  const canvasNames = new Map(canvases.map(canvas => [canvas.id, canvas.name]))
  const roleCards = new Map(cards.filter(card => (card.roleNames?.length || card.stateFamily) && !card.sourceAssetId).map(card => [card.id,
    { ...card, sceneIds: unique([...card.sceneIds, ...card.canvasIds.map(id => canvasNames.get(id) ?? '')]) }]))
  const mappedCanvases = new Set(cards.flatMap(card => card.canvasIds))
  const declaredScenes = new Set(cards.flatMap(card => card.sceneIds.map(sceneKey)))
  const projectWide = new Set<VideoCatalogAsset>()
  for (const canvas of canvases) {
    const sceneCanvas = !!videoSceneNumber(canvas.name) || mappedCanvases.has(canvas.id) ||
      scenesByCanvas.has(canvas.id) || declaredScenes.has(sceneKey(canvas.name))
    const originals = new Map(canvas.nodes.map(node => [node.id, node]))
    const categorized = canvas.nodes.filter(node => isAssetCategory(node.categoryId) && node.result?.type === 'image')
    const prioritized = new Set(categorized)
    const mirrors = new Set(categorized.flatMap(node => {
      const original = originals.get(clean(node.meta?.classificationMirrorOf))
      return original && !isAssetCategory(original.categoryId) && normalized(original.title) === normalized(node.title) &&
        original.result?.url === node.result?.url ? [original.id] : []
    }))
    const visualNames = new Map<string, number>()
    const templates: VideoCatalogAsset[] = []
    for (const node of [...categorized, ...canvas.nodes.filter(row => !prioritized.has(row))]) {
      const meta = node.meta ?? {}
      const source = originals.get(clean(meta.classificationMirrorOf))
      const differentFile = source?.result?.type === 'image' && node.result?.type === 'image' &&
        source.result.url && node.result.url && source.result.url !== node.result.url
      if (meta.projectReferenceProxy === true || mirrors.has(node.id) ||
        (source && !mirrors.has(source.id) && !differentFile)) continue
      const category = categoryOf(node)
      const matched = category && category !== 'audio' ? resolveVersion(node) : undefined
      const name = matched?.name || node.title.trim()
      if (!name || !category) continue
      const stableId = clean(meta.dramaAssetId) || clean(meta.assetId)
      const card = matched?.card
      const id = card?.id || stableId || 'node:' + canvas.id + ':' + node.id
      const sceneIds = [canvas.name, ...(scenesByCanvas.get(canvas.id) ?? [])]
      for (const scene of card?.sceneIds ?? []) {
        const mappedCanvas = card?.sceneCanvases?.[scene]
        if (mappedCanvas && mappedCanvas !== canvas.id) continue
        if (sceneKey(scene) === sceneKey(canvas.name) ||
          videoSceneNumber(canvas.name)?.includes('-') && videoSceneMatchRank(canvas.name, [scene]) === 2) sceneIds.push(scene)
      }
      const aliases = matched?.aliases ?? unique([clean(meta.dramaDisplayName),
        clean(meta.referenceTag).replace(/^@/, ''), ...(Array.isArray(meta.referenceAliases) ? meta.referenceAliases.map(clean) : [])])
        .filter(alias => alias !== name)
      const row: VideoCatalogAsset = { id, name, aliases, category: card?.category ?? category, ...(card && { libraryCard: true }),
        ...(card && roleCards.has(card.id) && { roleCard: roleCards.get(card.id) }),
        sceneIds: unique(sceneIds), canvasIds: [canvas.id], nodeId: node.id,
        ...(card?.imageVersionId ? { imageVersionId: card.imageVersionId } : {}),
        ...(card?.sourceAssetId ? { sourceAssetId: card.sourceAssetId } : {}),
        ...(node.result?.url ? { imageUrl: node.result.url } : {}) }
      rows.push(row)
      if (category !== 'audio') {
        const key = normalized(name)
        visualNames.set(key, (visualNames.get(key) ?? 0) + 1)
        const approved = projectId && !node.result && matchTemplateCard(node, cards, projectId, canvas.id)
        if (approved) {
          row.templateCard = approved
          templates.push(row)
        }
      }
      // The template is not an owner of the published file, even when both IDs already agree.
      if (card && !row.templateCard) {
        local.set(id, [...(local.get(id) ?? []), row])
        if (!sceneCanvas) projectWide.add(row)
      }
    }
    // A real namesake or another pending local image must still require an explicit choice.
    for (const row of templates) if (visualNames.get(normalized(row.name)) !== 1) delete row.templateCard
  }
  for (const card of cards) {
    const matches = local.get(card.id) ?? []
    const sceneNodes = matches.filter(row => !projectWide.has(row))
    const coveredScenes = new Set(sceneNodes.flatMap(row => row.sceneIds.map(sceneKey)))
    const coveredCanvases = new Set(sceneNodes.flatMap(row => row.canvasIds))
    const scopes = card.sceneIds.filter(id => !coveredScenes.has(sceneKey(id)))
    const canvasIds = card.canvasIds.filter(id => !coveredCanvases.has(id))
    const sceneIds = unique([...scopes, ...canvasIds.map(id => canvasNames.get(id) ?? '')])
    const sharedNodes = matches.filter(row => projectWide.has(row))
    if (sharedNodes.length) {
      // A library-board source can serve many scenes, while the binding still points at its actual canvas and node.
      for (const row of sharedNodes) row.sceneIds = unique([...row.sceneIds, ...sceneIds])
    } else if (!matches.length || scopes.length || canvasIds.length) {
      rows.push({ ...card, libraryCard: true, ...(roleCards.has(card.id) && { roleCard: roleCards.get(card.id) }), sceneIds, canvasIds, sceneCanvases:
        card.sceneCanvases && Object.fromEntries(Object.entries(card.sceneCanvases).filter(([scene]) => scopes.includes(scene))) })
    }
  }
  return rows
}

export function projectVideoAssetCatalog(projectId: string, expectedCanvasId: string, assets: readonly DramaVideoAsset[], proposedNodes?: SceneNodes['nodes']) {
  const state = useProjectCanvasStore.getState()
  const live = useGenerationCanvasStore.getState()
  if (!projectId || projectId !== state.projectId || !live.isReady || !state.canvases.some(canvas => canvas.id === expectedCanvasId))
    throw new Error('项目或绑定画布已切换，请在目标项目重新读取资产目录。')
  return mergeVideoAssetCatalog(assets, state.canvases.map(canvas => ({
    id: canvas.id, name: canvas.name, nodes: canvas.id === expectedCanvasId && proposedNodes ? proposedNodes :
      canvas.id === state.activeCanvasId ? live.nodes : canvas.snapshot.nodes,
  })), projectId)
}

export function readCanvasVideoAssetCatalog(data: Record<string, unknown>, background?: readonly SceneNodes[]) {
  const library = Array.isArray(data.assets) ? data.assets as DramaVideoAsset[] : []
  const projectId = clean(data.projectId)
  const catalog = background ? mergeVideoAssetCatalog(library, background, projectId) : projectVideoAssetCatalog(projectId, clean(data.expectedCanvasId), library)
  const scene = clean(data.scene)
  const target = (background ?? useProjectCanvasStore.getState().canvases).find(canvas => canvas.id === scene)
  const rows = scene ? catalog.map(row => {
    const rank = target && isCanvasVideoAsset(row, target.id) ? 4 : target && row.canvasIds.includes(target.id) ? 3 : videoSceneMatchRank(target?.name ?? scene, row.sceneIds)
    return { row, rank }
  }).filter(item => item.rank).sort((a, b) => b.rank - a.rank).map(item => item.row) : catalog
  if (scene) {
    // Placing a copy on another canvas must not narrow a project-wide card's scope.
    const visible = new Set(rows.filter(row => row.libraryCard).map(row => row.id))
    for (const card of library) {
      if (!card.sceneIds.length && !card.canvasIds.length && !visible.has(card.id)) rows.push(card)
    }
  }
  // Advertise the actual card, not a fictitious file on the empty node. Deduplicate before paging.
  const seen = new Set<string>()
  const available = rows.map((row): VideoCatalogAsset => row.templateCard ?? row).filter(row => {
    if (row.nodeId) return true
    if (seen.has(row.id)) return false
    seen.add(row.id)
    return true
  })
  const offset = typeof data.offset === 'number' ? data.offset : 0
  const limit = typeof data.limit === 'number' ? data.limit : 100
  const assets = available.slice(offset, offset + limit).map(({ id, name, aliases, category, sceneIds, canvasIds, nodeId, imageUrl }) =>
    ({ id, name, aliases, category, sceneIds, canvasIds, hasReferenceMedia: !!imageUrl, ...(nodeId ? { nodeId } : {}) }))
  return { assets, nextOffset: offset + assets.length < available.length ? offset + assets.length : null }
}
