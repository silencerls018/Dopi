import { parseOxlycLocalAssetUrl } from '../../../electron/shared/oxlycLocalAssetUrl'
import { getDesktopBridge } from '../../desktop/bridge'
import { getDesktopActiveProjectId } from '../../desktop/activeProject'
import { removeDramaMedia } from '../dramaAssets/demoteDramaAsset'
import { getLibrarySession, type LibraryDocument } from '../dramaAssets/librarySession'
import { emitCanvasGesture } from '../generationCanvas/events/canvasEventEmitter'
import { checkpointRemovedMedia } from '../generationCanvas/events/canvasUndoJournal'
import type { GenerationCanvasSnapshot } from '../generationCanvas/model/generationCanvasTypes'
import { unlinkDeletedAsset } from '../generationCanvas/model/unlinkDeletedAsset'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { persistActiveWorkbenchProjectNow } from '../project/workbenchProjectSession'
import type { TimelineState } from '../timeline/timelineTypes'
import { useWorkbenchStore } from '../workbenchStore'
import type { AssetRef } from './assetTypes'
import { AssetStillReferencedError, type DeleteAssetResultOutcome } from './deleteAssetResult'

class RecycleBinError extends Error {}

async function readLibrary(projectId: string) {
  const session = getLibrarySession(projectId)
  await session.load('publication')
  const state = session.snapshot()
  if (state.error || state.loading) throw new Error(state.error || 'Cannot read the asset library')
  return session
}

export async function usedInDramaLibrary(projectId: string, url: string) {
  const doc = (await readLibrary(projectId)).snapshot().document
  return !!doc && removeDramaMedia(doc, projectId, [url]) !== doc
}

function requireProject(projectId: string) {
  const current = useProjectCanvasStore.getState()
  const desktopId = getDesktopActiveProjectId()
  if (!projectId || current.projectId !== projectId || (desktopId && desktopId !== projectId) ||
    !current.canvases.some(canvas => canvas.id === current.activeCanvasId))
    throw new Error('Project changed while removing a library file')
  return current
}

/** Roll back only fields we actually changed. A save or recycle-bin request can overlap unrelated edits. */
function restoreFields<T extends object>(before: T, after: T, current: T): T {
  if (current === after) return before
  const restored = { ...current }
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)] as (keyof T)[])) {
    if (before[key] === after[key] || current[key] !== after[key]) continue
    if (Object.hasOwn(before, key)) restored[key] = before[key]
    else delete restored[key]
  }
  return restored
}

type Edit<T> = { before: T; after: T }
function restoreSnapshot({ before, after }: Edit<GenerationCanvasSnapshot>, current: GenerationCanvasSnapshot) {
  const restoreRows = <T extends { id: string }>(old: T[], applied: T[], live: T[]) => {
    if (applied === live) return old
    if (old === applied) return live
    const prior = new Map(old.map(item => [item.id, item]))
    const changed = new Map(applied.map(item => [item.id, item]))
    const rows = live.map(item => {
      const from = prior.get(item.id), to = changed.get(item.id)
      return from && to && from !== to ? restoreFields(from, to, item) : item
    })
    const ids = new Set(rows.map(item => item.id))
    old.forEach((item, i) => { if (!changed.has(item.id) && !ids.has(item.id)) rows.splice(i, 0, item) })
    return rows
  }
  const nodes = restoreRows(before.nodes, after.nodes, current.nodes)
  const ids = new Set(nodes.map(node => node.id))
  const edges = restoreRows(before.edges, after.edges, current.edges)
    .filter(edge => ids.has(edge.source) && ids.has(edge.target))
  return { ...current, nodes, edges, groups: restoreRows(before.groups ?? [], after.groups ?? [], current.groups ?? []) }
}

function withoutTimelineMedia(timeline: TimelineState, match: (url?: string) => boolean) {
  const tracks = timeline.tracks.map(track => {
    const clips = track.clips.flatMap(clip => {
      if (match(clip.url || clip.thumbnailUrl)) return []
      return match(clip.thumbnailUrl) ? [{ ...clip, thumbnailUrl: undefined }] : [clip]
    })
    return clips.length === track.clips.length && clips.every((clip, i) => clip === track.clips[i]) ? track : { ...track, clips }
  })
  return tracks.every((track, i) => track === timeline.tracks[i]) ? timeline : { ...timeline, tracks }
}

function publishSnapshot(projectId: string, snapshot: GenerationCanvasSnapshot) {
  useGenerationCanvasStore.setState({ nodes: snapshot.nodes, edges: snapshot.edges, groups: snapshot.groups })
  emitCanvasGesture([{ type: 'canvas.snapshot.restored', payload: { snapshot } }], { projectId })
}

function removalFilter(projectId: string, urls: string[], deletedFinalIds: string[]) {
  return (canvasId: string, snapshot: GenerationCanvasSnapshot) =>
    unlinkDeletedAsset(snapshot, { projectId, canvasId, urls, deletedFinalIds, fileDeleted: true })
}

function checkpointFileDeletion(canvasId: string, scrub: ReturnType<typeof removalFilter>) {
  checkpointRemovedMedia(useGenerationCanvasStore.getState().readDocumentSnapshot(), previous => scrub(canvasId, previous))
}

async function persist(projectId: string) {
  requireProject(projectId)
  const saved = await persistActiveWorkbenchProjectNow()
  if (saved?.id !== projectId) throw new Error('Unable to save before removing the asset')
}

/** Only called through the serialized, confirmed asset-browser operation. One file per transaction
 * allows a failed item in a multi-selection to retain its references without restoring earlier deletions. */
export async function deleteLibraryFile(asset: AssetRef, projectId: string): Promise<DeleteAssetResultOutcome> {
  const file = parseOxlycLocalAssetUrl(asset.renderUrl)
  if (!asset.renderUrl || file && file.projectId !== projectId ||
      asset.origin.source === 'project' && (!file || asset.origin.projectId !== projectId))
    throw new Error('The selected file does not belong to this project')
  requireProject(projectId)
  const urls = [asset.renderUrl]
  const matches = (url?: string) => {
    if (!file) return url === asset.renderUrl
    const ref = parseOxlycLocalAssetUrl(url)
    return ref?.projectId === projectId && ref.relativePath === file.relativePath
  }
  const bridge = getDesktopBridge()
  const trash = bridge?.workspace?.deleteFiles
  if (file && !trash) throw new Error('Desktop file deletion is unavailable')
  if (file?.relativePath.startsWith('.oxlyc/drama-media/') && !bridge?.dramaAssets?.read)
    throw new Error('Asset library service is unavailable')
  const library = file && asset.kind === 'image' && bridge?.dramaAssets?.read ? await readLibrary(projectId) : undefined
  const deletedFinalIds: string[] = []
  const scrub = removalFilter(projectId, urls, deletedFinalIds)
  const changes = new Map<string, Edit<GenerationCanvasSnapshot>>()
  let libraryEdit: Edit<LibraryDocument> | undefined
  let timelineEdit: Edit<TimelineState> | undefined
  let names: Record<string, string> = {}
  let removedResultCount = 0
  async function restoreLibrary() {
    if (libraryEdit && library) {
      const { before, after } = libraryEdit
      await library.update(current => {
        if (!current) throw new Error('Asset library changed during rollback')
        if (current === after) return before
        return { ...restoreFields(before, after, current),
          generation: restoreFields(before.generation, after.generation, current.generation) }
      })
    }
  }
  async function restoreProject() {
    const project = useProjectCanvasStore.getState()
    if (project.projectId !== projectId || (!changes.size && !timelineEdit && !Object.keys(names).length)) return
    const editor = useGenerationCanvasStore.getState()
    const canvases = project.canvases.map(canvas => {
      const edit = changes.get(canvas.id)
      if (!edit) return canvas
      const visible = canvas.id === project.activeCanvasId
      const snapshot = restoreSnapshot(edit, visible ? editor.readDocumentSnapshot() : canvas.snapshot)
      if (visible) publishSnapshot(projectId, snapshot)
      return { ...canvas, snapshot }
    })
    useProjectCanvasStore.setState({ canvases, audioAssetNames: { ...names, ...project.audioAssetNames } })
    if (timelineEdit && useWorkbenchStore.getState().timeline === timelineEdit.after)
      useWorkbenchStore.setState({ timeline: timelineEdit.before })
    editor.commitPersistedChange()
    await persist(projectId)
  }

  try {
    if (library?.snapshot().document) {
      await library.update(doc => {
        requireProject(projectId)
        if (!doc) throw new Error('Asset library changed before deletion')
        const after = removeDramaMedia(doc, projectId, urls)
        if (after !== doc) {
          libraryEdit = { before: doc, after }
          for (const [id, record] of Object.entries(doc.generation)) {
            if (record.selected && !after.generation[id]?.selected) deletedFinalIds.push(id)
          }
        }
        return after
      }).catch(error => { libraryEdit = undefined; throw error })
    }
    const project = requireProject(projectId)
    const editor = useGenerationCanvasStore.getState()
    const canvases = project.canvases.map(canvas => {
      const visible = canvas.id === project.activeCanvasId
      const before = visible ? editor.readDocumentSnapshot() : canvas.snapshot
      const after = scrub(canvas.id, before)
      if (before === after) return canvas
      changes.set(canvas.id, { before, after })
      removedResultCount += before.nodes.filter(node => [node.result, ...(node.history ?? [])].some(
        row => row && matches(row.url || row.thumbnailUrl))).length
      return { ...canvas, updatedAt: Date.now(), snapshot: after }
    })
    const before = useWorkbenchStore.getState().timeline
    const after = withoutTimelineMedia(before, matches)
    if (before !== after) {
      timelineEdit = { before, after }
      useWorkbenchStore.setState({ timeline: after })
    }
    names = Object.fromEntries(Object.entries(project.audioAssetNames).filter(([url]) => matches(url)))
    const active = changes.get(project.activeCanvasId)
    if (active) publishSnapshot(projectId, active.after)
    if (changes.size || Object.keys(names).length) {
      const audioAssetNames = { ...project.audioAssetNames }
      for (const url of Object.keys(names)) delete audioAssetNames[url]
      useProjectCanvasStore.setState({ canvases, audioAssetNames })
    }
    if (changes.size || timelineEdit || Object.keys(names).length) editor.commitPersistedChange()
    await persist(projectId)
    if (file && trash) {
      // Only changes made after confirmation can still reference this file. Never delete under a new edit.
      const live = requireProject(projectId)
      const document = library?.snapshot().document
      const timeline = useWorkbenchStore.getState().timeline
      if (document && removeDramaMedia(document, projectId, urls) !== document || withoutTimelineMedia(timeline, matches) !== timeline ||
        live.canvases.some(canvas => {
          const snapshot = canvas.id === live.activeCanvasId ? editor.readDocumentSnapshot() : canvas.snapshot
          return scrub(canvas.id, snapshot) !== snapshot
        })) throw new AssetStillReferencedError()
      const result = await trash({ projectId, relativePaths: [file.relativePath] })
      if (!result.deletedCount) throw new RecycleBinError()
    }
  } catch (error) {
    const repairs = await Promise.allSettled([restoreLibrary(), restoreProject()])
    const failed = repairs.find(result => result.status === 'rejected')
    if (failed) throw new AggregateError([error, failed.reason], 'Could not restore asset records', { cause: error })
    if (error instanceof RecycleBinError) return { removedResultCount: 0, deletedFileCount: 0, failedFileCount: 1 }
    throw error
  }
  const live = useProjectCanvasStore.getState()
  if (file && live.projectId === projectId) checkpointFileDeletion(live.activeCanvasId, scrub)
  return { removedResultCount, deletedFileCount: file ? 1 : 0, failedFileCount: 0 }
}
