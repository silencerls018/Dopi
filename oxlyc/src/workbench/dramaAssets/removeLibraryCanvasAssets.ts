import { dramaImageVersionId } from '../../../electron/shared/drama/videoAssetDirectory'
import { isAssetCategory } from '../assets/categorySource'
import { emitCanvasGesture } from '../generationCanvas/events/canvasEventEmitter'
import { checkpointRemovedMedia } from '../generationCanvas/events/canvasUndoJournal'
import type { GenerationCanvasNode, GenerationCanvasSnapshot } from '../generationCanvas/model/generationCanvasTypes'
import { excludeTransferredNodes } from '../generationCanvas/model/graphOps'
import { isShotNumberedNode } from '../../../electron/shared/canvasNodeDefaults'
import { unlinkDeletedAsset, type LibraryRemoval } from '../generationCanvas/model/unlinkDeletedAsset'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { normalizeStoreSnapshot } from '../generationCanvas/store/canvasSnapshotNormalizer'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import type { ProjectGenerationCanvasEntry } from '../project/projectRecordSchema'
import { categoryCardOwner, sameImage } from './classifiedDramaAssets'
import { getLibrarySession } from './librarySession'

type Links = NonNullable<ProjectGenerationCanvasEntry['dramaCategoryLinks']>
type Snapshot = GenerationCanvasSnapshot
type Impact = { nodes: number; shots: number }
const text = (value: unknown) => typeof value === 'string' ? value : ''
const baseId = (value: unknown) => text(value).split(':image:')[0]

// Bindings in older projects can carry an ID without a URL. Resolve this only after matching
// a binding. An identical file on a different card or pasted directly is not a match.
function imageIndex(projectId: string, ids: ReadonlySet<string>) {
  const images = new Map<string, string>()
  const generation = getLibrarySession(projectId).snapshot().document?.generation
  for (const id of ids) {
    const record = generation?.[id]
    const current = record?.selected ?? record?.provisional
    if (current?.projectId === projectId) images.set(id, current.url)
    for (const image of record?.history ?? []) {
      if (image.projectId === projectId) images.set(dramaImageVersionId(id, image), image.url)
    }
  }
  return images
}

function sceneSources(snapshot: Snapshot, links: Links, ids: ReadonlySet<string>, images: ReadonlyMap<string, string>,
  placed: ReadonlySet<string>) {
  const keep = new Set(links.filter(link => !ids.has(link.assetId)).map(link => link.nodeId))
  const homes = new Map(links.filter(link => ids.has(link.assetId) && !keep.has(link.nodeId)).map(link => [link.nodeId, link]))
  const sources = new Map<string, string>()
  const remove = new Set<string>()
  // Missing originals can still be referenced by another scene or exist in the undo journal.
  for (const [id, link] of homes) sources.set(id, link.verifiedCopy?.nodeUrl || images.get(link.assetId) || '')
  for (const node of snapshot.nodes) {
    const meta = node.meta
    const owner = baseId(categoryCardOwner(node, placed))
    const link = homes.get(node.id)
    const url = node.result?.url || ''
    const managed = text(meta?.dramaCategoryImage)
    const expected = managed || link?.verifiedCopy?.nodeUrl || (link && images.get(link.assetId))
    const independent = node.derivedFrom || node.regeneratedFrom || meta?.classificationMirrorOf
    // A moved node or a new user upload occupying a former placement keeps its file and wiring.
    if (keep.has(node.id) || independent || (owner && !ids.has(owner)) ||
      (link && !isAssetCategory(node.categoryId)) || (expected && url && !sameImage(expected, url))) {
      sources.delete(node.id)
      continue
    }
    const owned = ids.has(owner || baseId(meta?.assetId)) || ids.has(baseId(meta?.dramaFollowCardId)) ||
      ids.has(baseId(meta?.dramaImageVersionId))
    if (!link && !owned) continue
    sources.set(node.id, url || sources.get(node.id) || images.get(owner) || '')
    // Only the recorded original (or a library-managed template from an older project)
    // is deleted. A live/recoverable job must still have somewhere to deliver its result.
    const template = owner && !placed.has(owner) && (managed || /^drama:[^:]+:library$/.test(text(meta?.groupKey)))
    if ((link || template) && isAssetCategory(node.categoryId) && !meta?.projectReferenceProxy &&
      node.status !== 'queued' && node.status !== 'running' && node.status !== 'recoverable') remove.add(node.id)
  }
  return { sources, remove }
}

function detachOwner(node: GenerationCanvasNode, ids: ReadonlySet<string>) {
  const meta = node.meta
  if (!meta) return node
  const keys = ['assetId', 'dramaAssetId', 'dramaFollowCardId', 'dramaImageVersionId'].filter(key => ids.has(baseId(meta[key])))
  if (!keys.length) return node
  const next = { ...meta }
  for (const key of keys) delete next[key]
  if (!next.dramaAssetId) {
    delete next.dramaDisplayName
    delete next.dramaCategoryImage
    if (/^drama:[^:]+:library$/.test(text(next.groupKey))) delete next.groupKey
  }
  return { ...node, meta: next }
}

function cleanScene(projectId: string, canvasId: string, before: Snapshot, library: LibraryRemoval,
  remove: ReadonlySet<string>, impact?: Impact) {
  const clean = unlinkDeletedAsset(before, { projectId, canvasId, urls: [], library })
  if (impact) {
    impact.nodes += remove.size
    const sources = library.sources.get(canvasId)
    const wired = new Set(before.edges.filter(edge => sources?.has(edge.source)).map(edge => edge.target))
    impact.shots += clean.nodes.filter((node, i) => isShotNumberedNode(node) &&
      (node !== before.nodes[i] || wired.has(node.id))).length
  }
  const after = remove.size ? excludeTransferredNodes(clean, remove, new Set()) : clean
  const nodes = after.nodes.map(node => detachOwner(node, library.ids))
  return nodes.some((node, i) => node !== after.nodes[i]) ? { ...after, nodes } : after
}

// The journal holds this callback until older edits expire. Capture IDs and URLs, never whole scenes.
function undoFilter(projectId: string, canvasId: string, links: Links, library: LibraryRemoval, placed: ReadonlySet<string>) {
  return (snapshot: Snapshot) => {
    const scene = sceneSources(snapshot, links, library.ids, library.images, placed)
    const sources = new Map(library.sources).set(canvasId, scene.sources)
    return cleanScene(projectId, canvasId, snapshot, { ...library, sources }, scene.remove)
  }
}

// Older project files accept unvalidated rows until a scene is opened. Use the same repair
// path only for malformed scenes, and never persist a repair when no removal was needed.
function storedScene(snapshot: Snapshot) {
  if (snapshot.nodes.every(node => node?.id) && snapshot.edges.every(edge => edge?.source && edge.target) &&
    !snapshot.groups?.some(group => !Array.isArray(group?.nodeIds) ||
      group.inputLinks && (!Array.isArray(group.inputLinks) || group.inputLinks.some(link => !link?.sourceNodeId)) ||
      group.outputLinks && (!Array.isArray(group.outputLinks) || group.outputLinks.some(link => !link?.targetNodeId)))) return snapshot
  return normalizeStoreSnapshot(snapshot, { preserveInFlight: true })
}

function projectRemoval(projectId: string, assetIds: readonly string[], apply: boolean, recovering = false): Impact {
  const impact = { nodes: 0, shots: 0 }
  const project = useProjectCanvasStore.getState()
  const ids = new Set(assetIds.filter(Boolean))
  if (!ids.size || !projectId || project.projectId !== projectId) return impact
  const editor = useGenerationCanvasStore.getState()
  const images = imageIndex(projectId, ids)
  const sources = new Map<string, Map<string, string>>()
  const library = { ids, images, sources }
  const placed = new Set(project.canvases.flatMap(entry => entry.dramaCategoryLinks?.map(link => link.assetId) ?? []))
  const scenes = project.canvases.map(entry => {
    const active = editor.isReady && entry.id === project.activeCanvasId
    const before = active ? editor.readDocumentSnapshot() : storedScene(entry.snapshot)
    const links = entry.dramaCategoryLinks ?? []
    const scene = sceneSources(before, links, ids, images, placed)
    for (const link of links) {
      const file = link.verifiedCopy?.finalUrl || scene.sources.get(link.nodeId)
      if (file && ids.has(link.assetId) && !images.has(link.assetId)) images.set(link.assetId, file)
    }
    sources.set(entry.id, scene.sources)
    return { entry, before, active, remove: scene.remove, links }
  })
  const canvases = scenes.map(({ before, entry, remove, links }) => {
    const snapshot = cleanScene(projectId, entry.id, before, library, remove, impact)
    const kept = links.filter(link => !ids.has(link.assetId))
    if (snapshot === before && kept.length === links.length) return entry
    return { ...entry, snapshot, updatedAt: Date.now(), dramaCategoryLinks: kept }
  })
  if (!apply) return impact
  const activeIndex = scenes.findIndex(scene => scene.active)
  const active = scenes[activeIndex]
  if (active) {
    const { before, entry, links, remove } = active
    const after = canvases[activeIndex] === entry ? before : canvases[activeIndex].snapshot
    if (after !== before) {
      // Bypass Delete's reverse propagation. The library has already committed this removal.
      useGenerationCanvasStore.setState({ nodes: after.nodes, edges: after.edges, groups: after.groups,
        selectedNodeIds: editor.selectedNodeIds.filter(id => !remove.has(id)),
        ...(remove.has(editor.pendingConnectionSourceId) && { pendingConnectionSourceId: '', pendingConnectionSourceSide: 'right' as const }) })
      emitCanvasGesture([{ type: 'canvas.snapshot.restored', payload: { snapshot: after } }], { source: 'runtime', projectId })
    }
    if (after !== before || !recovering && (editor.canUndo || editor.canRedo))
      checkpointRemovedMedia(after, undoFilter(projectId, entry.id, links, library, placed))
  }
  if (canvases.some((entry, i) => entry !== project.canvases[i])) {
    useProjectCanvasStore.setState({ canvases })
    editor.commitPersistedChange()
  }
  return impact
}

export function countLibraryCanvasImpact(projectId: string, ids: readonly string[]): Impact {
  return projectRemoval(projectId, ids, false)
}

export function removeLibraryCanvasAssets(projectId: string, ids: readonly string[], recovering = false): void {
  projectRemoval(projectId, ids, true, recovering)
}
