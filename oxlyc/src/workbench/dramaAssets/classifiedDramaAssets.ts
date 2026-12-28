import type { DramaVideoAsset } from '../../../electron/shared/drama/videoAssetDirectory'
import { imageCopyMap } from '../../../electron/shared/drama/imageReferenceCopies'
import { referenceFileKey } from '../../../electron/shared/drama/canvasCardImage'
import { templateAssetCategory } from '../../../electron/shared/drama/templateReference'
import { parseOxlycLocalAssetUrl } from '../../../electron/shared/oxlycLocalAssetUrl'
import { getDesktopBridge } from '../../desktop/bridge'
import { categoryForAsset, assetNameKey, isAssetCategory } from '../assets/categorySource'
import { createGenerationNode } from '../generationCanvas/model/graphOps'
import { getGenerationNodeFootprintSize } from '../generationCanvas/model/generationNodeKinds'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { createNodeId } from '../generationCanvas/store/canvasIds'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import type { ProjectGenerationCanvasEntry } from '../project/projectRecordSchema'
import { getLibrarySession } from './librarySession'

type Entry = ProjectGenerationCanvasEntry
type Card = Pick<DramaVideoAsset, 'id' | 'name' | 'category' | 'aliases'>
type Copies = ReadonlyMap<string, string>

/** Legacy board slots have their own assetId. Only a real library identity outranks a name match. */
export function categoryCardOwner(node: GenerationCanvasNode, published?: ReadonlySet<string>) {
  const explicit = node.meta?.dramaAssetId
  if (typeof explicit === 'string' && explicit) return explicit
  const id = node.meta?.assetId
  if (typeof id === 'string' && (published?.has(id) || /^drama-(character|scene|prop)-/.test(id))) return id
}

export function belongsToCategory(node: GenerationCanvasNode, card: Card, published?: ReadonlySet<string>) {
  if (node.categoryId !== categoryForAsset[card.category] || node.meta?.projectReferenceProxy) return false
  const owner = categoryCardOwner(node, published)
  if (owner) return owner === card.id
  if (node.meta?.assetId === card.id) return true
  if (!node.title) return false
  const title = assetNameKey(node.title)
  return [card.name, ...card.aliases].some(name => assetNameKey(name) === title)
}

export function sameImage(left: string, right: string, copies?: Copies) {
  return referenceFileKey('image', copies?.get(left) ?? left) === referenceFileKey('image', copies?.get(right) ?? right)
}

/** Only compare named candidates, never hash an entire project merely because the canvas opened. */
export async function compareCategoryFiles(projectId: string, groups: Iterable<readonly string[]>) {
  const copies = new Map<string, string>()
  const compare = getDesktopBridge()?.assets?.identicalProjectImages
  const batches: Set<string>[] = []
  for (const urls of groups) {
    if (new Set(urls).size < 2) continue
    const batch = batches.at(-1)
    if (!batch || batch.size + urls.length > 256) batches.push(new Set(urls))
    else for (const url of urls) batch.add(url)
  }
  for (const urls of batches) {
    const verified = await imageCopyMap(projectId, [...urls], compare)
    for (const [from, to] of verified) copies.set(from, to)
  }
  return copies
}

function classifiedImage(node: GenerationCanvasNode, card: DramaVideoAsset, url: string) {
  const result = { id: card.imageVersionId || 'drama-video:' + card.id, type: 'image' as const,
    url, thumbnailUrl: url, assetName: card.name, createdAt: Date.now() }
  const history = [result, ...(node.history ?? []).filter(row => row.url !== url)]
  const title = !node.meta?.canvasTitleOverride && (node.title === node.meta?.dramaDisplayName ||
    card.aliases.some(alias => assetNameKey(alias) === assetNameKey(node.title))) ? card.name : node.title
  const aliases = [...new Set([...card.aliases, node.title].filter(name => name && name !== title))]
  return { ...node, title, result, history, status: 'success' as const,
    meta: { ...node.meta, dramaAssetId: card.id, dramaDisplayName: card.name, dramaImageVersionId: card.imageVersionId,
      dramaCategoryImage: url, referenceAliases: aliases, assetType: card.category, visualTag: card.category } }
}

/** Place a published card once. The library file stays in place and the canvas node keeps its own identity. */
export function placeCategoryCards(entry: Entry, cards: readonly DramaVideoAsset[], projectId: string, copies: Copies,
  prompts: ReadonlyMap<string, string> = new Map()): Entry {
  if (!cards.length) return entry
  const nodes = [...entry.snapshot.nodes]
  const published = new Set([...prompts.keys(), ...cards.map(card => card.id)])
  const links = new Map(entry.dramaCategoryLinks?.map(row => [row.assetId, row]))
  const used = new Set([...links.values()].map(link => link.nodeId))
  const nextRow = new Map<string, { x: number; y: number; height: number }>()
  const occupied = new Set(entry.snapshot.edges.map(edge => edge?.source))
  for (const node of nodes) {
    const saved = node?.meta?.videoAssetBindings
    if (Array.isArray(saved)) for (const row of saved) {
      if (row?.nodeId && row.canvasId === entry.id && (row.imageUrl || row.referencePolicy === 'pinned' ||
        row.imageVersionId || String(row.id).startsWith('node:'))) occupied.add(row.nodeId)
    }
  }
  let changed = false
  function remember(card: DramaVideoAsset, node: GenerationCanvasNode) {
    const prior = links.get(card.id)
    const nodeUrl = node.result?.url, finalUrl = card.finalImageUrl
    const copy = finalUrl && nodeUrl && nodeUrl !== finalUrl ? { nodeUrl, finalUrl } : undefined
    if (prior?.nodeId === node.id && !prior.awaitingFinal && prior.verifiedCopy?.nodeUrl === copy?.nodeUrl &&
      prior.verifiedCopy?.finalUrl === copy?.finalUrl) return
    links.set(card.id, { assetId: card.id, nodeId: node.id, ...(copy && { verifiedCopy: copy }) })
    used.add(node.id)
    changed = true
  }
  for (const card of cards) {
    if (card.sourceAssetId || !card.fromBreakdown) continue
    const file = card.finalImageUrl
    if (file && parseOxlycLocalAssetUrl(file)?.projectId !== projectId) continue
    const categoryId = categoryForAsset[card.category]
    const link = links.get(card.id)
    const linkedId = link?.nodeId
    const linked = linkedId && nodes.find(node => node?.id === linkedId)
    if (card.finalDemoted && !file) {
      if (link && !linked && !link.awaitingFinal) {
        links.set(card.id, { assetId: card.id, nodeId: link.nodeId, awaitingFinal: true })
        changed = true
      }
      continue
    }
    // A fresh approval after demotion may recreate the original. Never re-place ordinary missing or moved nodes.
    if (linked && linked.categoryId !== categoryId || linkedId && !linked && !(link?.awaitingFinal && file)) continue
    const owner = linked && categoryCardOwner(linked, published)
    const original = linked && (!owner || owner === card.id) ? linked : undefined
    if (original && !file) continue
    if (original && file && original.result?.url && sameImage(original.result.url, file, copies)) {
      remember(card, original)
      continue
    }
    const candidates = nodes.filter(node => node && (!used.has(node.id) || node.id === linkedId) &&
      belongsToCategory(node, card, published))
    let node = file && candidates.find(item => item.result?.type === 'image' && item.result.url &&
      sameImage(item.result.url, file, copies)) || undefined
    const template = (item: GenerationCanvasNode) => {
      if (templateAssetCategory(item) !== card.category) return false
      if (item.id === linkedId || (item.meta?.dramaAssetId || item.meta?.assetId) === card.id) return true
      if (item.meta?.dramaAssetId || cards.some(other => other.id === item.meta?.assetId)) return false
      return !cards.some(other => other !== card && other.fromBreakdown && !other.sourceAssetId && belongsToCategory(item, other))
    }
    if (!node && !file) {
      const templates = candidates.filter(template)
      if (templates.length === 1) node = templates[0]
    }
    if (!node && file) {
      const free = candidates.filter(item => !occupied.has(item.id) && !item.locked && !item.meta?.canvasTitleOverride &&
        (template(item) || item.id === linkedId && item.status === 'success' &&
          !!item.result?.url && item.meta?.dramaCategoryImage === item.result.url))
      if (free.length === 1) {
        node = classifiedImage(free[0], card, file)
        nodes[nodes.indexOf(free[0])] = node
        changed = true
      }
    }
    if (!node) {
      const draft = createGenerationNode({ id: createNodeId('image'), kind: 'image', title: card.name, prompt: prompts.get(card.id) })
      const placed: GenerationCanvasNode = { ...draft, categoryId, meta: { assetId: card.id, dramaAssetId: card.id,
        dramaDisplayName: card.name, assetType: card.category, visualTag: card.category,
        referenceAliases: card.aliases, groupKey: 'drama:' + card.category + ':library' } }
      node = file ? classifiedImage(placed, card, file) : placed
      // Lay the batch out below existing work. Never move existing nodes, switch category or change selection.
      let row = nextRow.get(categoryId)
      if (!row) {
        let y = 120
        for (const item of nodes) if (item?.categoryId === categoryId && item.position) {
          y = Math.max(y, item.position.y + getGenerationNodeFootprintSize(item.kind, item.size, item).height + 56)
        }
        row = { x: 120, y, height: 0 }
        nextRow.set(categoryId, row)
      }
      const size = getGenerationNodeFootprintSize(node.kind, node.size, node)
      if (row.x > 120 && row.x + size.width > 2100) {
        row.x = 120
        row.y += row.height + 56
        row.height = 0
      }
      node.position = { x: row.x, y: row.y }
      row.x += size.width + 48
      row.height = Math.max(row.height, size.height)
      nodes.push(node)
      changed = true
    }
    remember(card, node)
  }
  if (!changed) return entry
  return { ...entry, updatedAt: Date.now(), snapshot: { ...entry.snapshot, nodes },
    dramaCategoryLinks: [...links.values()] }
}

export async function syncClassifiedDramaAssets(
  projectId: string,
  directory: readonly DramaVideoAsset[],
  cancelled: () => boolean,
  previouslyPublished?: ReadonlySet<string>,
) {
  const cards = directory.filter(card => card.fromBreakdown && !card.sourceAssetId)
  if (!cards.length) return
  const project = useProjectCanvasStore.getState()
  const graph = useGenerationCanvasStore.getState()
  if (project.projectId !== projectId || !graph.isReady || !project.canvases.length) return
  const activeId = project.activeCanvasId
  const published = new Set(cards.map(card => card.id))
  const roots = new Map<string, string>()
  const byCanvas = new Map<string, DramaVideoAsset[]>()
  const categorized = new Map<string, GenerationCanvasNode[]>()
  for (const canvas of project.canvases) {
    for (const link of canvas.dramaCategoryLinks ?? []) roots.set(link.assetId, canvas.id)
    const nodes = canvas.id === activeId ? graph.nodes : canvas.snapshot.nodes
    categorized.set(canvas.id, nodes.filter(node => isAssetCategory(node?.categoryId)))
  }
  const comparisons: string[][] = []
  const candidates = new Map<string, { canvasId: string; node: GenerationCanvasNode }[]>()
  for (const card of cards) {
    const rows = [...categorized].flatMap(([canvasId, nodes]) => roots.has(card.id) && roots.get(card.id) !== canvasId
      ? [] : nodes.filter(node => belongsToCategory(node, card, published)).map(node => ({ canvasId, node })))
    candidates.set(card.id, rows)
    if (card.finalImageUrl) comparisons.push([card.finalImageUrl, ...rows.flatMap(({ node }) =>
      node.result?.type === 'image' && node.result.url ? [node.result.url] : [])])
  }
  const session = getLibrarySession(projectId)
  const needPrompts = cards.some(card => !card.finalImageUrl && !roots.has(card.id))
  const [copies] = await Promise.all([compareCategoryFiles(projectId, comparisons),
    needPrompts && session.snapshot().loading ? session.load('publication') : undefined])
  for (const card of cards) {
    const rows = candidates.get(card.id)!
    const file = card.finalImageUrl
    const match = file ? rows.find(({ node }) => node.result?.type === 'image' && node.result.url && sameImage(node.result.url, file, copies)) : undefined
    const home = roots.get(card.id) ?? match?.canvasId ?? rows.find(row => row.node.meta?.dramaAssetId === card.id)?.canvasId ??
      rows.find(row => templateAssetCategory(row.node) === card.category)?.canvasId ??
      card.canvasIds.find(id => categorized.has(id)) ?? rows[0]?.canvasId ?? activeId
    if (!byCanvas.has(home)) byCanvas.set(home, [])
    byCanvas.get(home)!.push(card)
  }
  const live = useProjectCanvasStore.getState(), editor = useGenerationCanvasStore.getState()
  if (cancelled() || live.projectId !== projectId || !editor.isReady) return
  const doc = session.snapshot().document
  // A file comparison can finish after a user deletion. The directory may include newer
  // publications absent from this window's cache, so exclude only confirmed deletions.
  const deleted = new Set(doc?.library.assets.filter(asset => asset.userDeleted).map(asset => asset.id))
  const prompts = new Map(doc?.library.assets.map(asset => [asset.id, asset.prompt]))
  const sceneCreations: { canvasId: string; nodeIds: string[] }[] = []
  let changed = false
  const canvases = live.canvases.map(canvas => {
    const selected = byCanvas.get(canvas.id)?.filter(card => !deleted.has(card.id))
    if (!selected?.length) return canvas
    const visible = canvas.id === live.activeCanvasId
    const current = visible ? { ...canvas, snapshot: editor.readDocumentSnapshot() } : canvas
    const after = placeCategoryCards(current, selected, projectId, copies, prompts)
    if (current === after) return canvas
    changed = true
    // Placement also updates existing templates and repairs missing links. Only
    // freshly appended nodes from this publication are new to the user.
    const nodeIds: string[] = []
    if (previouslyPublished) {
      for (const node of after.snapshot.nodes.slice(current.snapshot.nodes.length)) {
        const assetId = node.meta?.dramaAssetId
        if (typeof assetId === 'string' && !previouslyPublished.has(assetId)) nodeIds.push(node.id)
      }
    }
    if (visible) {
      useGenerationCanvasStore.setState({
        nodes: after.snapshot.nodes,
        ...(nodeIds.length && { transientCreatedNodeIds: nodeIds }),
      })
    } else if (nodeIds.length) sceneCreations.push({ canvasId: canvas.id, nodeIds })
    return after
  })
  if (changed) {
    useProjectCanvasStore.setState({ canvases, ...(sceneCreations.length && { transientSceneCreations: sceneCreations }) })
    editor.commitPersistedChange()
  }
}
