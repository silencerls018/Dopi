import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { blockingLineArtPrompt } from '../shared/blockingLineArt'
import { isLocalBlockingTemplate, mayHaveMissedLocalMovement, SHOT_REFERENCE_BATCH_SIZE } from '../shared/sceneBlocking'
import { hasPendingBlockingSubmission } from './generationQueue'
import type { SceneBlockingLookup, SceneBlockingPatch, SceneBlockingRecord, SceneBlockingSnapshot, ShotReferenceBatch, ShotReferenceResult } from '../shared/sceneBlocking'
import { linkKnownCanvases, type SceneCanvasEntry } from '../shared/drama/sceneCanvasLinks'
import { readDramaDocument } from '../dramaAssets/libraryStore'
import { resolveWorkspaceRelativePath } from '../workspace/workspacePaths'
import { createShotBatchInspector, inspectSceneBlocking, listSceneBlocking, saveSceneBlocking } from './store'
import { blockingSceneCast, blockingSceneContentKey, blockingScriptCatalog } from './scriptCatalog'
import { draftBlockingFrames, legacyLocalOpening } from './prepareDraft'
import { listChatScripts } from './chatScripts'
import type { BlockingScriptSource } from '../shared/sceneBlocking'
import { missingBlockingScript, type BlockingDraftPreview } from '../shared/blockingGeneration'

function catalogsForProject(root: string, projectId: string, source?: BlockingScriptSource) {
  const catalog = blockingScriptCatalog(root, projectId, source || {})
  if (source && catalog.status === 'ready') return [catalog]
  const registered = listChatScripts(root, projectId).filter(s =>
    catalog.status !== 'ready' || !catalog.ref || !('sourceKey' in catalog.ref) || catalog.ref.sourceKey !== s.sourceKey)
  const candidates = catalog.status === 'ready' ? registered : [...catalog.sources.filter(s => !('sourceKey' in s)), ...registered]
  const catalogs = candidates.flatMap(candidate => {
    const selected = 'sourceKey' in candidate ? { sourceKey: candidate.sourceKey }
      : { sourceCanvasId: candidate.sourceCanvasId, sourceNodeId: candidate.sourceNodeId }
    const resolved = blockingScriptCatalog(root, projectId, selected)
    if (resolved.status !== 'ready') return []
    // Ambiguous canvas sources include ordinary notes, generated prompts and scene scripts.
    // Only numbered or explicitly headed scenes identify themselves without a source selection.
    if (!('sourceKey' in candidate)) return [{ ...resolved, scenes: resolved.scenes.filter(scene => scene.heading !== '剧本正文') }]
    return [resolved]
  })
  return catalog.status === 'ready' ? [catalog, ...catalogs] : catalogs
}

export function listPreparationSceneIds(root: string, projectId: string): string[] {
  const known = listSceneBlocking(root, projectId).flatMap(s => s.sceneId ? [s.sceneId] : [])
  try {
    const scripts = catalogsForProject(root, projectId).flatMap(c => c.scenes.map(s => s.sceneId))
    return [...new Set([...scripts, ...known])]
  } catch (error) {
    // Still offer manually written scenes and report script problems per unprepared scene.
    if (known.length) return known
    throw error
  }
}

function sceneMatches(root: string, projectId: string, state: SceneBlockingSnapshot, sceneId: string) {
  return catalogsForProject(root, projectId, state.record?.source).flatMap(catalog => {
    const scene = catalog.scenes.find(entry => entry.sceneId === sceneId)
    return scene ? [{ catalog, scene }] : []
  })
}

function localSource(root: string, projectId: string, state: SceneBlockingSnapshot, sceneId: string) {
  const matches = sceneMatches(root, projectId, state, sceneId)
  if (new Set(matches.map(({ scene }) => blockingSceneContentKey(scene))).size > 1)
    throw new Error('多份剧本使用同一场号，请在画布助手中选择原剧本并保存这场的站位提示词。')
  if (!matches.length) throw new Error(missingBlockingScript)
  const { scene, catalog } = matches[0]
  return { scene, catalog, roster: blockingSceneCast(catalog.library, sceneId), identityContext: catalog.identityContext }
}

/** Compare an earlier machine draft without mutating its image, revision, actors, or hand-edited text. */
export function previewLocalBlockingDraft(root: string, projectId: string, sceneId: string,
  state = inspectSceneBlocking(root, { projectId, sceneId })): BlockingDraftPreview {
  if (state.sourceIssue) throw new Error(state.sourceIssue)
  const record = state.record
  const preview: BlockingDraftPreview = { revision: record?.revision ?? 0 }
  if (!record || (record.A.promptOrigin !== 'local' && record.B.promptOrigin !== 'local')) return preview
  const { scene, roster, identityContext } = localSource(root, projectId, state, sceneId)
  // Old previews may have omitted silent actors and all action after the first standalone
  // speaker cue. Only refresh descriptions which exactly match the original machine output.
  const generated = record.A.promptOrigin === 'local' && record.A.description === legacyLocalOpening(scene, record.movement)
  const previous = generated ? { ...record, A: { ...record.A, description: '' } } : record
  const draft = draftBlockingFrames(scene, roster, state.colors ?? {}, previous, identityContext)
  const oldHeader = '单幅场次站位图，' + scene.heading + '。从上向下 45° 斜俯拍全景，人物脚下位置与相对距离清楚可见。\n'
  if (draft.movement && generated && mayHaveMissedLocalMovement(record) && scene.sourceRevision === record.source?.revision &&
      record.A.prompt.startsWith(oldHeader) && record.A.description === legacyLocalOpening(scene, '', true) && !hasPendingBlockingSubmission(root, projectId, sceneId)) {
    preview.movement = draft.movement
    preview.B = draft.B
  }
  for (const slot of ['A','B'] as const) {
    const current = record[slot]
    if (current.promptOrigin !== 'local' || (slot === 'B' && !record.movement.trim())) continue
    if (current.prompt !== draft[slot].prompt || current.description !== draft[slot].description) preview[slot] = draft[slot]
  }
  if (preview.A || preview.B) { preview.roleIds = draft.roleIds; preview.colors = draft.colors }
  return preview
}

function pendingLocalDraft(root: string, projectId: string, state: SceneBlockingSnapshot) {
  const { record, sceneId } = state
  if (!record || !sceneId || state.sourceIssue) return
  const pending = (['A','B'] as const).filter(slot => !record[slot].image && isLocalBlockingTemplate(record[slot]) &&
    (slot === 'A' || record.movement.trim()))
  if ((!pending.length && !mayHaveMissedLocalMovement(record)) || hasPendingBlockingSubmission(root, projectId, sceneId)) return
  const preview = previewLocalBlockingDraft(root, projectId, sceneId, state)
  const patch: SceneBlockingPatch = {}
  for (const slot of pending) {
    const frame = preview[slot]
    if (frame) patch[slot] = { ...frame, promptOrigin: 'local' }
  }
  if (preview.movement && preview.B) {
    patch.movement = preview.movement
    patch.B = { ...preview.B, promptOrigin: 'local' }
  }
  if (patch.A || patch.B) return { patch, preview }
}

export function inspectSceneForShot(root: string, query: SceneBlockingLookup): SceneBlockingSnapshot {
  return projectShotSnapshot(root, query.projectId, inspectSceneBlocking(root, query))
}

const shotBatch = z.object({
  projectId: z.string().min(1).max(350),
  canvases: z.array(z.object({ canvasId: z.string(), knownVersion: z.string().max(64).optional() }).strict())
    .min(1).max(SHOT_REFERENCE_BATCH_SIZE),
}).strict()

/** Compare after projection: a changed script or missing image may not bump a board revision. */
export async function inspectScenesForShots(root: string, input: ShotReferenceBatch): Promise<ShotReferenceResult[] | null> {
  const { projectId, canvases } = shotBatch.parse(input)
  const inspect = createShotBatchInspector(root, projectId)
  if (!inspect) return null
  const results: ShotReferenceResult[] = []
  let started = performance.now()
  for (const { canvasId, knownVersion } of canvases) {
    if (performance.now() - started >= 8) {
      await new Promise<void>(resolve => setImmediate(resolve))
      started = performance.now()
    }
    try {
      const snapshot = projectShotSnapshot(root, projectId, inspect(canvasId))
      const version = createHash('sha256').update(JSON.stringify(snapshot)).digest('hex')
      results.push(version === knownVersion ? { canvasId, version } : { canvasId, version, snapshot })
    } catch (error) {
      results.push({ canvasId, error: error instanceof Error ? error.message : String(error) })
    }
  }
  return results
}

/** Recover only verifiable old machine-written staging for a shot; the accepted frame stays intact. */
function projectShotSnapshot(root: string, projectId: string, state: SceneBlockingSnapshot): SceneBlockingSnapshot {
  const { record, sceneId } = state
  if (!record || !sceneId || state.sourceIssue || (!state.readyA && !mayHaveMissedLocalMovement(record))) return state
  const legacy = (slot: 'A' | 'B') => record[slot].promptOrigin === 'local' && !!record[slot].description.trim() &&
    record[slot].prompt.includes('以带朝向的人形色块和姓名标注人物')
  if (!legacy('A') && !legacy('B')) return state
  let preview: BlockingDraftPreview
  try { preview = previewLocalBlockingDraft(root, projectId, sceneId, state) }
  catch { return state } // Missing or ambiguous script; the accepted description is still available.
  const frames: Pick<SceneBlockingRecord, 'A' | 'B'> = { A: record.A, B: record.B }
  for (const slot of ['A', 'B'] as const) {
    const description = preview[slot]?.description
    if (legacy(slot) && description?.trim() && description.trim() !== record[slot].description.trim()) {
      frames[slot] = { ...record[slot], description }
    }
  }
  if (preview.movement && preview.B) {
    frames.B = { ...record.B, ...preview.B, promptOrigin: 'local' }
    return { ...state, record: { ...record, ...frames, movement: preview.movement } }
  }
  return { ...state, record: { ...record, ...frames } }
}

/** Editor-only inference before a script has an asset library or bound canvas. Never gates a free canvas. */
export function resolveScriptCanvasScene(root: string, projectId: string, canvasId: string): string | null {
  const projectFile = resolveWorkspaceRelativePath(root, '.oxlyc/project.json')
  if (!fs.existsSync(projectFile)) return null
  const project = JSON.parse(fs.readFileSync(projectFile, 'utf8'))
  if (project.id !== projectId) throw new Error('画布所属项目已变化，请重新打开项目。')
  const stored = project.payload?.generationCanvases
  const canvases: SceneCanvasEntry[] = Array.isArray(stored) && stored.length
    ? stored.filter((c: { id?: unknown; name?: unknown } | null) => typeof c?.id === 'string' && typeof c.name === 'string')
    : project.payload?.generationCanvas ? [{ id: 'canvas-1-1', name: '1-1', snapshot: project.payload.generationCanvas }] : []
  if (!canvases.some(c => c.id === canvasId)) return null
  let catalogs: ReturnType<typeof catalogsForProject>
  try { catalogs = catalogsForProject(root, projectId) } catch { return null }
  const scenes = new Map<string, Set<string>>()
  for (const { scenes: entries } of catalogs) {
    for (const scene of entries) {
      if (scene.heading === '剧本正文') continue
      const content = scenes.get(scene.sceneId) ?? new Set()
      content.add(blockingSceneContentKey(scene))
      scenes.set(scene.sceneId, content)
    }
  }
  const document = readDramaDocument(root, projectId, { readOnly: true }).document
  const prior: Record<string, string> = Object.create(null)
  for (const [id, target] of Object.entries(document?.sceneCanvases ?? {})) {
    if (typeof target === 'string') prior[id] = target
  }
  for (const { sceneId, canvasId: linkedCanvas, canvasUnlinked } of listSceneBlocking(root, projectId)) {
    if (sceneId && (linkedCanvas || canvasUnlinked) && !(sceneId in prior)) prior[sceneId] = linkedCanvas || ''
  }
  // A deliberate unlink, a removed old canvas or an explicit reassignment wins over a similar name.
  const ids = new Set([...scenes.keys(), ...Object.keys(prior)])
  const links = linkKnownCanvases([...ids].map(id => ({ id })), canvases, prior)
  const matched = Object.keys(links).filter(id => links[id] === canvasId)
  if (matched.length !== 1) return null
  const id = matched[0]
  return scenes.get(id)?.size === 1 && (!(id in prior) || prior[id] === canvasId) ? id : null
}

export function inspectEditorScene(root: string, query: SceneBlockingLookup) {
  const state = inspectSceneBlocking(root, query)
  if (state.record) {
    try {
      const upgrade = pendingLocalDraft(root, query.projectId, state)
      if (upgrade) return { ...state, colors: upgrade.preview.colors ?? state.colors, record: { ...state.record, movement: upgrade.patch.movement ?? state.record.movement,
        A: { ...state.record.A, ...upgrade.patch.A }, B: { ...state.record.B, ...upgrade.patch.B } } }
    } catch { /* Keep the accepted text readable when the original script cannot be verified. */ }
  }
  if (state.sceneId || !query.canvasId || query.sceneId) return state
  const sceneId = resolveScriptCanvasScene(root, query.projectId, query.canvasId)
  return sceneId ? inspectSceneBlocking(root, { ...query, sceneId }) : state
}

export async function prepareCanvasSceneBlocking(root: string, query: SceneBlockingLookup & {sceneId: string}) {
  inspectSceneBlocking(root, query) // also checks explicit scene/canvas ownership
  if (!query.canvasId) return prepareSceneBlocking(root, query.projectId, query.sceneId)
  const resolved = inspectEditorScene(root, { projectId: query.projectId, canvasId: query.canvasId })
  if (resolved.sceneId !== query.sceneId) throw new Error('未能确认这张画布与本场的关联，请核对场次。')
  const state = await prepareSceneBlocking(root, query.projectId, query.sceneId)
  if (!state.record || state.record.canvasId === query.canvasId) return state
  return saveSceneBlocking(root, { projectId: query.projectId, sceneId: query.sceneId, expectedRevision: state.record.revision,
    patch: { canvasId: query.canvasId } })
}

/** Local preparation spends no quota. Authored plans (including manual edits) take precedence. */
export async function prepareSceneBlocking(root: string, projectId: string, sceneId: string): Promise<SceneBlockingSnapshot> {
  let state = inspectSceneBlocking(root, { projectId, sceneId })
  if (state.sourceIssue) throw new Error(state.sourceIssue)
  const upgrade = pendingLocalDraft(root, projectId, state)
  if (upgrade) state = saveSceneBlocking(root, { projectId, sceneId, expectedRevision: state.record!.revision,
    patch: upgrade.patch, expectedColors: upgrade.preview.colors }, upgrade.preview.roleIds)
  const record = state.record
  const haveA = state.readyA || Boolean(record?.A.prompt.trim())
  if (haveA && record) {
    if (!record.movement.trim()) return state
    if (state.readyB || record.B.prompt.trim()) return state
  }

  // An explicitly authored movement and usable A are sufficient for B even without a script.
  // In particular, keep an adopted A image when filling in a manual scene's missing B.
  if (haveA && record?.movement.trim()) {
    const description = record.B.description.trim() || record.movement
    const labels = Object.fromEntries([...record.A.actors, ...record.B.actors].map(actor => [actor.name, state.colors?.[actor.id]]))
    const prompt = ['单幅 45° 斜俯拍全景，沿用开场图的视角、场景、地标与角色配色。',
      (record.A.description || record.A.prompt).slice(0, 16000), '走位：' + record.movement, '只画动作完成时的站位：' + description,
      Object.entries(labels).map(([name, color]) => [name, color].filter(Boolean).join(' ')).join('；')].filter(Boolean).join('\n')
    return saveSceneBlocking(root, { projectId, sceneId, expectedRevision: record.revision, patch: { B: { prompt: blockingLineArtPrompt(prompt), description, promptOrigin: 'local' } } })
  }

  const { scene, catalog, roster, identityContext } = localSource(root, projectId, state, sceneId)
  const draft = draftBlockingFrames(scene, roster, state.colors || {}, record, identityContext)
  const patch: SceneBlockingPatch = { movement: draft.movement, A: { ...draft.A, promptOrigin: 'local' } }
  if (draft.movement && !record?.B.prompt.trim() && !state.readyB) patch.B = { ...draft.B, promptOrigin: 'local' }
  if (!record?.A.image && !record?.B.image) patch.source = { ...catalog.ref, revision: scene.sourceRevision }
  const canvasId = state.canvasId
  if (canvasId) patch.canvasId = canvasId
  return saveSceneBlocking(root, { projectId, sceneId, expectedRevision: record?.revision ?? 0, patch,
    expectedColors: draft.colors }, draft.roleIds)
}
