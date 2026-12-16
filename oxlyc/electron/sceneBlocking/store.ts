import { c0Control } from '../shared/textCharacters'
import fs from 'node:fs'
import { EventEmitter } from 'node:events'
import { createHash, randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { sniffMediaContentType } from '../assets/sniffMediaContentType'
import { dramaImageKey, readDramaDocument, saveDramaImage } from '../dramaAssets/libraryStore'
import { localAssetUrl } from '../assets/assetPaths'
import { writeJsonFileAtomic } from '../jsonFile'
import { blockingPhases, isFirstBlockingDescription } from '../shared/sceneBlocking'
import { blockingEndpointPatchSchema, blockingEndpointRecordSchema } from '../shared/blockingEndpointSchema'
import { conflictingVideoScene, linkKnownCanvases, uniqueVideoScene } from '../shared/drama/sceneCanvasLinks'
import { lookupBlockingSourceRevision } from './scriptCatalog'
import { blockingPenColor } from '../shared/blockingLineArt'
import { isBoundShotBlockingImage } from '../shared/shotBlockingLinks'
import { snapshotShotBlockingCue, shotBlockingResultCue, submittedShotBlockingColors } from '../shared/shotBlockingResultCue'
import { assertInsideWorkspace, resolveWorkspaceRelativePath } from '../workspace/workspacePaths'
import { blockingActorColor, emptyBlockingFrame, resolveBlockingColors, type BlockingFrame, type SceneBlockingRecord, type SceneBlockingSave,
  type SceneBlockingLookup, type SceneBlockingSnapshot, type BlockingFramePatch, type SceneBlockingAdopt } from '../shared/sceneBlocking'

const id = z.string().trim().min(1).max(350).refine(s => !(s in Object.prototype) && !c0Control.test(s))
const coord = z.number().finite().min(0).max(100)
const actor = z.object({ id, name: z.string().trim().min(1).max(300), x: coord, y: coord, facing: z.number().finite().min(0).max(360) }).strict()
const anchor = z.object({ label: z.string().trim().min(1).max(400), x: coord, y: coord }).strict()
const frameFields = z.object({
  actors: z.array(actor).max(200).refine(list => new Set(list.map(a => a.id)).size === list.length, '人物身份重复'),
  anchors: z.array(anchor).max(200), prompt: z.string().max(100000), promptOrigin: z.literal('local').optional(), description: z.string().max(16000),
}).strict()
const phase = z.enum(blockingPhases)
const shotPosition = z.object({ start: z.string().trim().min(1).max(16000), end: z.string().trim().max(16000).optional() }).strict()
  .transform(({ start, end }) => end && end !== start ? { start, end } : { start })
const mediaKey = z.string().regex(/^\.oxlyc\/drama-media\/[a-f0-9]{64}\.(?:png|jpg|webp)$/)
const validImage = z.object({ mediaKey, url: z.string(), name: z.string(), syncToCanvas: z.boolean().optional(), referenceImageKey: mediaKey.optional() })
const frameSchema = frameFields.extend({ image: validImage.optional() })
const hash = z.string().regex(/^[a-f0-9]{64}$/)
const source = z.object({ revision: hash, sourceKey: hash.optional(), sourceCanvasId: id.optional(), sourceNodeId: id.optional() }).strict()
const base = { canvasId: id.optional(), movement: z.string().max(16000) }
const recordSchema = z.object({ ...base, canvasId: id.or(z.literal('')).optional(), source: source.optional(), sceneId: id, revision: z.number().int().positive(),
  bindings: z.record(id, phase), shotPositions: z.record(id, shotPosition).optional(), shotEndpoints: blockingEndpointRecordSchema.optional(),
  A: frameSchema, B: frameSchema })
const lookupSchema = z.object({ projectId: id, sceneId: id.optional(), canvasId: id.optional() }).strict()
const byteLimit = 32 * 1024 * 1024
const dataUrl = z.string().max(Math.ceil(byteLimit / 3) * 4 + 40)
const paletteSchema = z.record(id, z.string().regex(/^hsl\(\d{1,3}(?:\.\d)?, 70%, (?:34|46|59)%\)$/))
const saveSchema = z.object({
  projectId: id, sceneId: id, expectedRevision: z.number().int().nonnegative(),
  patch: z.object({ ...base, source: source.nullable().optional(), movement: base.movement.optional(), A: frameFields.partial().optional(),
    B: frameFields.partial().optional(), bindings: z.record(id, phase.nullable()).optional(),
    shotPositions: z.record(id, shotPosition.nullable()).optional(), shotEndpoints: blockingEndpointPatchSchema.optional() }).strict(),
  images: z.object({ A: dataUrl.optional(), B: dataUrl.optional() }).strict().optional(),
  syncToCanvas: z.boolean().optional(), referenceImageKey: mediaKey.optional(),
  expectedColors: paletteSchema.optional(),
}).strict()
const documentSchema = z.object({ version: z.literal(1), projectId: id, colors: paletteSchema.optional(),
  diagramMediaKeys: z.array(mediaKey).optional(), records: z.array(recordSchema) })
const name = '.oxlyc/scene-blocking.json'
export const sceneBlockingEvents = new EventEmitter()

type BlockingProject = { records: SceneBlockingRecord[]; colors: Record<string, string>; diagramMediaKeys: string[]; directory: SceneDirectory }
let recentProject: { file: string; projectId: string; signature: string; value: BlockingProject } | undefined
function blockingFileStatus(root: string) {
  const file = resolveWorkspaceRelativePath(root, name)
  return { file, stat: fs.statSync(file, { throwIfNoEntry: false }) }
}
// A hint for video directory refreshes. Never infer deletion from a failed stat.
export function mayHaveShotBoard(root: string): boolean {
  try { return !!blockingFileStatus(root).stat } catch { return true }
}
function readBlockingProject(root: string, projectId: string, { file, stat } = blockingFileStatus(root)) {
  const signature = fileSignature(stat)
  const directory = sceneDirectory(root, projectId)
  if (recentProject?.file === file && recentProject.projectId === projectId && recentProject.signature === signature
      && recentProject.value.directory === directory) return recentProject.value
  const doc = stat ? documentSchema.parse(JSON.parse(fs.readFileSync(file, 'utf8'))) : null
  if (doc && doc.projectId !== projectId) throw new Error('站位资料属于另一个项目。')
  const records = doc?.records ?? []
  // The original local preparer wrote its first 350-character guess into bindings along with
  // both machine frames in revision one. Subsequent writes can contain indistinguishable user
  // choices. Only release the untouched first draft so edits to a node excerpt can take effect.
  for (const record of records) {
    if (record.revision === 1 && record.source && record.movement && !record.shotPositions && !record.shotEndpoints && Object.keys(record.bindings).length &&
      [record.A, record.B].every(frame => frame.promptOrigin === 'local' && frame.prompt.startsWith('单幅场次站位图，') &&
        !frame.image && !frame.actors.length && !frame.anchors.length)) record.bindings = {}
  }
  // Older video nodes can still reference a previous A/B after replacing or invalidating it.
  const diagramMediaKeys = new Set(doc?.diagramMediaKeys)
  for (const row of records) {
    for (const frame of [row.A, row.B]) if (frame.image) diagramMediaKeys.add(frame.image.mediaKey)
  }
  const usedIds = records.flatMap(record => [...record.A.actors, ...record.B.actors].map(actor => actor.id))
  const assigned = resolveBlockingColors(doc?.colors || {}, usedIds)
  if (doc && !doc.colors) {
    // Older diagrams used the identity hash directly. Retain valid images; only a
    // frame containing an identity whose colour actually changed needs repainting.
    for (const row of records) {
      for (const frame of [row.A, row.B]) {
        if (frame.actors.some(actor => assigned[actor.id] !== blockingActorColor(actor.id))) delete frame.image
      }
    }
  }
  const value = { records, colors: resolveBlockingColors(assigned, directory.roleIds), diagramMediaKeys: [...diagramMediaKeys], directory }
  recentProject = { file, projectId, signature, value }
  return value
}

type SavedPen = { canvasId: string; canvasName: string; name: string; color: string }
type PenNode = Parameters<typeof isBoundShotBlockingImage>[0] & { result?: {type:string;id:string;url:string} }
type SceneDirectory = { links: Map<string, string>; videoScenes: Map<string, string | undefined>; sceneIds: string[]; roleIds: string[]; pens: SavedPen[]; roleNames: Map<string,string> }
const nameKey = (name: string) => name.normalize('NFKC').trim().toLowerCase()
const penKey = (color: string) => nameKey(color).replace(/线$/u,'').replace(/色$/u,'')
// Video preflight may run for dozens of shots. Parse the potentially multi-megabyte asset
// library just once per on-disk change, even when it came from a different editing surface.
let recentDirectory: { root: string; projectId: string; signature: string; value: SceneDirectory } | undefined
function fileSignature(stat?: fs.Stats): string {
  return stat ? [stat.ino, stat.mtimeMs, stat.ctimeMs, stat.size].join(':') : '-'
}
function sceneDirectory(root: string, projectId: string): SceneDirectory {
  const signature = ['.oxlyc/drama-assets.json', '.oxlyc/drama-assets.backup.json', '.oxlyc/project.json'].map(name =>
    fileSignature(fs.statSync(resolveWorkspaceRelativePath(root, name), { throwIfNoEntry: false }))).join('|')
  if (recentDirectory?.projectId === projectId && recentDirectory.root === root && recentDirectory.signature === signature) {
    return recentDirectory.value
  }
  const { document } = readDramaDocument(root, projectId, { readOnly: true })
  const library = document?.library as Partial<import('../shared/drama/model').DramaLibrary> | undefined
  const scenes = library?.scenes || []
  const prior = Object.fromEntries(Object.entries(document?.sceneCanvases || {}).filter((p): p is [string, string] => typeof p[1] === 'string'))
  let links = new Map(Object.entries(prior))
  const videoScenes = new Map<string, string | undefined>()
  const pens = new Map<string, SavedPen>()
  const projectFile = resolveWorkspaceRelativePath(root, '.oxlyc/project.json')
  if (fs.existsSync(projectFile)) {
    const project = JSON.parse(fs.readFileSync(projectFile, 'utf8'))
    if (project.id !== projectId) throw new Error('场次画布属于另一个项目。')
    const stored: unknown = project.payload?.generationCanvases
    const entries = Array.isArray(stored) && stored.length ? stored : project.payload?.generationCanvas
      ? [{ id: 'canvas-1-1', name: '1-1', snapshot: project.payload.generationCanvas }] : stored
    if (Array.isArray(entries)) {
      const canvases = entries.filter(entry => typeof entry?.id === 'string' && typeof entry?.name === 'string')
      for (const canvas of canvases) {
        const nodes: PenNode[] = Array.isArray(canvas.snapshot?.nodes) ? canvas.snapshot.nodes : []
        videoScenes.set(canvas.id, uniqueVideoScene(nodes))
        const images = nodes.filter(node => typeof node?.id === 'string' && isBoundShotBlockingImage(node))
        const byId = new Map(images.map(node => [node.id, node]))
        for (const image of images) {
          const selected = image.result?.type === 'image' ? image.result : undefined
          const actors = selected
            ? shotBlockingResultCue(image, selected, byId)?.actors ?? submittedShotBlockingColors(image, selected, byId)
            : snapshotShotBlockingCue(image)?.actors
          for (const { name, color } of actors ?? []) {
            const entry = { canvasId: canvas.id, canvasName: canvas.name, name: nameKey(name), color: blockingPenColor(color) }
            pens.set(JSON.stringify([canvas.id, entry.name, penKey(entry.color)]), entry)
          }
        }
      }
      const ids = new Set([...scenes.map(scene => scene.id), ...Object.keys(prior)])
      links = new Map(Object.entries(linkKnownCanvases([...ids].map(id => ({ id })), canvases, prior)))
    }
  }
  const roles = new Set<string>()
  const roleNames = new Map<string,string>()
  for (const asset of library?.assets || []) {
    if (asset.category !== 'character' || asset.archived) continue
    for (const usage of asset.usages || []) {
      const role = asset.subjectId || usage.roleKey || asset.subject || asset.id
      if (role) {
        roles.add(role)
        roleNames.set(role, asset.subject || usage.roleName || asset.name)
      }
    }
  }
  const value = { links, videoScenes, sceneIds: scenes.map(scene => scene.id), roleIds: [...roles], pens: [...pens.values()], roleNames }
  recentDirectory = { root, projectId, signature, value }
  return value
}

/** Return pens for the requested identities. A selected diagram is the authority for its drawn colours. */
export function readShotPenColors(root: string, projectId: string, sceneId: string, canvasId: string | undefined,
  colors: Record<string,string>, roles: readonly { id: string; name?: string }[]) {
  const directory = sceneDirectory(root, projectId)
  const known = new Map<string,string>()
  const choices: Record<string,string[]> = Object.create(null)
  const used = new Set(directory.pens.map(entry => penKey(entry.color)))
  const identities = new Map(roles.map(role => [role.id, role.name || directory.roleNames.get(role.id) || role.id]))
  const canonical = new Map<string,string>()
  for (const [id,name] of identities) {
    if (!Object.hasOwn(colors,id)) continue
    const catalogIds = [...directory.roleNames].filter(([,label]) => nameKey(label) === nameKey(name)).map(([key]) => key)
    canonical.set(id, directory.roleNames.has(id) || catalogIds.length !== 1 ? id : catalogIds[0])
    const matches = directory.pens.filter(entry => entry.name === nameKey(name))
    const local = matches.filter(entry => canvasId ? entry.canvasId === canvasId : entry.canvasId === sceneId || entry.canvasName === sceneId)
    const unique = new Map((local.length ? local : matches).map(entry => [penKey(entry.color),entry.color]))
    if (unique.size === 1) known.set(id, [...unique.values()][0])
    else if (unique.size > 1) choices[id] = [...unique.values()]
  }
  for (const id of [...identities.keys()].sort()) {
    if (known.has(id) || choices[id] || !Object.hasOwn(colors,id)) continue
    const key = canonical.get(id) || id
    if (known.has(key)) { known.set(id, known.get(key)!); continue }
    const tone = colors[key] || colors[id]
    const preferred = blockingPenColor(tone)
    let color = preferred
    if (used.has(penKey(color))) {
      // The saved hue can already be the name of a manually drawn pen. Try other distinguishable ink names.
      const hue = Number(/^hsl\(\s*([\d.]+)/iu.exec(tone)?.[1] ?? 0)
      const alternatives = [46,34,59].flatMap(light => Array.from({length:12}, (_,index) =>
        blockingPenColor('hsl(' + ((hue + 150 * index) % 360) + ', 70%, ' + light + '%)')))
      color = alternatives.find(value => !used.has(penKey(value))) ?? preferred
    }
    used.add(penKey(color))
    known.set(id,color)
    if (identities.has(key)) known.set(key,color)
  }
  return { penColors: Object.fromEntries(known), ...(Object.keys(choices).length && { penColorOptions: choices }) }
}

const verifiedImages = new Map<string, { signature: string; valid: boolean }>()
function validStoredImage(root: string, mediaKey: string): boolean {
  const file = resolveWorkspaceRelativePath(root, mediaKey)
  const stat = fs.statSync(file, { throwIfNoEntry: false })
  if (!stat?.isFile() || !stat.size || stat.size > byteLimit) return false
  const signature = fileSignature(stat)
  const cached = verifiedImages.get(file)
  if (cached?.signature === signature) return cached.valid
  const hash = createHash('sha256').update(fs.readFileSync(file)).digest('hex')
  const valid = mediaKey.includes('/' + hash + '.')
  if (verifiedImages.size >= 1000) verifiedImages.clear()
  verifiedImages.set(file, { signature, valid })
  return valid
}

function ready(root: string, frame?: BlockingFrame): boolean {
  return !!frame?.image && validStoredImage(root, frame.image.mediaKey)
}

function snapshot(root: string, projectId: string, sceneId: string | null, colors: Record<string, string>, record?: SceneBlockingRecord, linkedCanvas?: string): SceneBlockingSnapshot {
  const resolved = linkedCanvas !== undefined && record && (linkedCanvas || undefined) !== record.canvasId
    ? { ...record, canvasId: linkedCanvas || undefined } : record
  const palette = sceneId && Object.keys(colors).length ? { colors } : {}
  const binding = linkedCanvas === '' ? { canvasUnlinked: true } : linkedCanvas ? { canvasId: linkedCanvas } : {}
  if (record?.source) {
    const current = lookupBlockingSourceRevision(root, projectId, record.sceneId, record.source)
    if (current !== record.source.revision) return {
      sceneId, record: resolved || null, readyA: false, readyB: false, ...palette, ...binding,
      sourceIssue: current ? '本场剧本已修改，请核对站位后重新采用图片。' : '无法找到原来的场次剧本，请核对来源或转为手动排位。',
      ...(current ? { currentSourceRevision: current } : {}),
    }
  }
  return { sceneId, record: resolved || null, readyA: ready(root, record?.A), readyB: !!record?.movement && ready(root, record.B), ...palette, ...binding }
}

function sceneLinks(records: SceneBlockingRecord[], directory: SceneDirectory): Map<string, string> {
  const links = new Map(directory.links)
  const officialTargets = new Set(links.values())
  for (const { sceneId, canvasId } of records) {
    if (links.has(sceneId) || canvasId === undefined) continue
    const stale = officialTargets.has(canvasId) || conflictingVideoScene(sceneId, directory.videoScenes.get(canvasId))
    links.set(sceneId, stale ? '' : canvasId)
  }
  return links
}

function resolveScene(links: Map<string, string>, directory: SceneDirectory, query: SceneBlockingLookup): string | null {
  if (!query.canvasId) return query.sceneId || null
  const matches = new Set<string>()
  for (const [scene, canvas] of links) if (canvas === query.canvasId) matches.add(scene)
  if (matches.size > 1) throw new Error('多个场次关联同一个画布，请先核对场次关联。')
  const scene = [...matches][0]
  if (query.sceneId && ((scene && scene !== query.sceneId) || (links.has(query.sceneId) && links.get(query.sceneId) !== query.canvasId)
    || (!links.has(query.sceneId) && conflictingVideoScene(query.sceneId, directory.videoScenes.get(query.canvasId))))) {
    throw new Error('场次与画布不匹配，请重新选择场次。')
  }
  return scene || query.sceneId || null
}

export function projectBlockingImageUrls(root: string, projectId: string): string[] {
  id.parse(projectId)
  return readBlockingProject(root, projectId).diagramMediaKeys.flatMap(key =>
    [key, localAssetUrl(projectId, key), resolveWorkspaceRelativePath(root, key)])
}

export function listSceneBlocking(root: string, projectId: string): SceneBlockingSnapshot[] {
  id.parse(projectId)
  const { records, colors, directory } = readBlockingProject(root, projectId)
  const { sceneIds } = directory
  const links = sceneLinks(records, directory)
  const ids = new Set([...sceneIds, ...links.keys(), ...records.map(row => row.sceneId)])
  const byId = new Map(records.map(row => [row.sceneId, row]))
  return [...ids].map(scene => snapshot(root, projectId, scene, colors, byId.get(scene), links.get(scene)))
}

export function inspectSceneBlocking(root: string, request: SceneBlockingLookup): SceneBlockingSnapshot {
  const query = lookupSchema.parse(request)
  if (!query.sceneId && !query.canvasId) throw new Error('请选择场次或画布。')
  const { records, colors, directory } = readBlockingProject(root, query.projectId)
  const links = sceneLinks(records, directory)
  const scene = resolveScene(links, directory, query)
  return snapshot(root, query.projectId, scene, colors, records.find(row => row.sceneId === scene), scene ? links.get(scene) : undefined)
}

/** Background sync has nothing to project in a project without a saved board.
 * Explicit editor lookups still resolve scene links before the first save. */
export function createShotBatchInspector(root: string, projectId: string) {
  id.parse(projectId)
  const status = blockingFileStatus(root)
  if (!status.stat) return null
  const { records, colors, directory } = readBlockingProject(root, projectId, status)
  if (!records.length) return null
  const links = sceneLinks(records, directory)
  const byId = new Map(records.map(row => [row.sceneId, row]))
  return (canvasId: string) => {
    const scene = resolveScene(links, directory, { projectId, canvasId: id.parse(canvasId) })
    return snapshot(root, projectId, scene, colors, scene ? byId.get(scene) : undefined, scene ? links.get(scene) : undefined)
  }
}

function applyFrame(previous: BlockingFrame, patch?: BlockingFramePatch, invalidateImage = false): BlockingFrame {
  const next = { ...previous, ...patch }
  if (patch?.prompt !== undefined && previous.prompt !== patch.prompt && !patch.promptOrigin) delete next.promptOrigin
  if (invalidateImage || (!isDeepStrictEqual(next, previous) && !isFirstBlockingDescription(previous, next))) delete next.image
  return next
}

function imageBytes(value: string) {
  const header = /^data:(image\/(?:png|jpeg|webp));base64,/i.exec(value)
  if (!header) throw new Error('请选择 PNG、JPEG 或 WebP 图片。')
  const bytes = Buffer.from(value.slice(header[0].length), 'base64')
  const mime = sniffMediaContentType(bytes.subarray(0, 64))
  if (bytes.length > byteLimit || mime !== header[1].toLowerCase() || !hasRasterPayload(mime, bytes)) {
    throw new Error('图片内容无效或超过 32 MB。')
  }
  return bytes
}

function hasRasterPayload(mime: string, bytes: Buffer): boolean {
  if (mime === 'image/png') return bytes.length > 45 && bytes.toString('ascii', 12, 16) === 'IHDR'
    && bytes.readUInt32BE(16) > 0 && bytes.readUInt32BE(20) > 0 && bytes.includes('IDAT') && bytes.includes('IEND')
  if (mime === 'image/jpeg') return bytes.length > 20 && bytes.includes(Buffer.from([0xff, 0xda])) && bytes.includes(Buffer.from([0xff, 0xd9]))
  return mime === 'image/webp' && bytes.length > 20
    && bytes.readUInt32LE(4) + 8 <= bytes.length && ['VP8 ', 'VP8L', 'VP8X'].includes(bytes.toString('ascii', 12, 16))
}

// MCP and desktop IPC are served by the Electron main process. The read/compare/replace
// transaction is synchronous so another entry point cannot overwrite an in-flight edit.
export function saveSceneBlocking(root: string, request: SceneBlockingSave, promptRoleIds: string[] = []): SceneBlockingSnapshot {
  return commitSceneBlocking(root, request, {}, promptRoleIds)
}

function commitSceneBlocking(root: string, request: SceneBlockingSave, localized: Partial<Record<'A' | 'B', Buffer>> = {}, promptRoleIds: string[] = []): SceneBlockingSnapshot {
  const { projectId, sceneId, patch, expectedRevision, images, expectedColors, syncToCanvas, referenceImageKey } = saveSchema.parse(request)
  const project = readBlockingProject(root, projectId)
  const records = [...project.records]
  const index = records.findIndex(row => row.sceneId === sceneId)
  const previous = records[index] || { sceneId, revision: 0, movement: '', A: emptyBlockingFrame(), B: emptyBlockingFrame(), bindings: {} }
  const { directory } = project
  const links = sceneLinks(records, directory)
  const linkedCanvas = patch.canvasId ?? links.get(sceneId)
  const canvasId = linkedCanvas || undefined
  resolveScene(links, directory, { sceneId, projectId, canvasId })
  const movement = (patch.movement ?? previous.movement).trim()
  const sourceChanged = patch.source !== undefined && !isDeepStrictEqual(previous.source || null, patch.source)
  const selectedSource = patch.source === undefined ? previous.source : patch.source
  if (selectedSource && lookupBlockingSourceRevision(root, projectId, sceneId, selectedSource) !== selectedSource.revision) {
    throw new Error('本场剧本或来源已变更，请先核对最新原文。')
  }
  const updated: SceneBlockingRecord = { ...previous, ...(canvasId ? { canvasId } : {}), movement,
    bindings: { ...previous.bindings }, A: applyFrame(previous.A, patch.A, sourceChanged),
    B: applyFrame(previous.B, patch.B, sourceChanged || movement !== previous.movement) }
  if (selectedSource) updated.source = selectedSource
  else delete updated.source
  if (linkedCanvas === '' && !directory.links.has(sceneId)) updated.canvasId = ''
  else if (!canvasId) delete updated.canvasId
  const actorIds = [...updated.A.actors, ...updated.B.actors].map(a => a.id).concat(promptRoleIds)
  const colors = resolveBlockingColors(project.colors, actorIds)
  if (expectedColors && actorIds.some(id => expectedColors[id] && colors[id] !== expectedColors[id])) {
    throw new Error('另一场刚分配了角色颜色，请重新载入配色后再保存站位图。')
  }
  if (!movement && (images?.B || localized.B)) {
    throw new Error('请先填写本场调度动作。')
  }
  for (const [key, value] of Object.entries(patch.bindings || {})) {
    if (value) updated.bindings[key] = value
    else delete updated.bindings[key]
  }
  if (patch.shotPositions) {
    const positions = { ...previous.shotPositions }
    for (const [key, value] of Object.entries(patch.shotPositions)) {
      if (value) positions[key] = value
      else delete positions[key]
    }
    if (Object.keys(positions).length) updated.shotPositions = positions
    else delete updated.shotPositions
  }
  if (patch.shotEndpoints) {
    const endpoints = { ...previous.shotEndpoints }
    for (const [key, changes] of Object.entries(patch.shotEndpoints)) {
      if (typeof changes?.start === 'object' && changes.start?.fromShotId === key) throw new Error('开场只能衔接上一镜的结尾。')
      const pair = changes ? { ...endpoints[key], ...changes } : {}
      const start = pair.start, end = pair.end
      if (start || end) endpoints[key] = { ...(start && { start }), ...(end && { end }) }
      else delete endpoints[key]
    }
    if (Object.keys(endpoints).length) updated.shotEndpoints = endpoints
    else delete updated.shotEndpoints
  }
  const pending: Array<{ slot: 'A' | 'B'; bytes: Buffer }> = []
  for (const slot of ['A', 'B'] as const) {
    const input = images?.[slot]
    const bytes = localized[slot] || (input && imageBytes(input))
    if (!bytes) continue
    const key = dramaImageKey(bytes)
    const old = previous[slot].image
    if (old?.mediaKey === key && ready(root, previous[slot])) updated[slot].image = {
      ...old, ...(syncToCanvas && { syncToCanvas }), ...(slot === 'B' && referenceImageKey && { referenceImageKey }),
    }
    else pending.push({ slot, bytes })
  }
  const pendingA = pending.find(item => item.slot === 'A')
  const openingKey = pendingA ? dramaImageKey(pendingA.bytes) : updated.A.image?.mediaKey
  if (referenceImageKey && (!(images?.B || localized.B) || referenceImageKey !== openingKey))
    throw new Error('开场图已更新，请用当前开场图生成走位后站位。')
  if (updated.B.image?.referenceImageKey && updated.B.image.referenceImageKey !== openingKey) delete updated.B.image
  // Identical retries, including those that lost their success response, succeed without a new revision.
  if (index >= 0 && !pending.length && isDeepStrictEqual(updated, previous)) return snapshot(root, projectId, sceneId, colors, previous, linkedCanvas)
  if (expectedRevision !== previous.revision) throw new Error('本场站位已更新，请重新读取后再保存。')
  for (const { slot, bytes } of pending) {
    const key = dramaImageKey(bytes)
    const existing = resolveWorkspaceRelativePath(root, key)
    if (fs.existsSync(existing) && !validStoredImage(root, key)) {
      // Restore an altered content-addressed object, retaining the old bytes separately.
      fs.renameSync(existing, existing + '.damaged-' + randomUUID())
    }
    const image = saveDramaImage(root, projectId, sceneId + '-' + slot, bytes)
    updated[slot].image = { mediaKey: image.mediaKey, name: image.name, url: image.url,
      ...(syncToCanvas && { syncToCanvas }), ...(slot === 'B' && referenceImageKey && { referenceImageKey }) }
  }
  updated.revision++
  if (index === -1) records.push(updated)
  else records[index] = updated
  const diagramMediaKeys = new Set(project.diagramMediaKeys)
  for (const frame of [updated.A, updated.B]) if (frame.image) diagramMediaKeys.add(frame.image.mediaKey)
  writeJsonFileAtomic(resolveWorkspaceRelativePath(root, name), { version: 1, projectId, colors, records, diagramMediaKeys: [...diagramMediaKeys] })
  sceneBlockingEvents.emit('changed', { projectId, sceneId, canvasId, revision: updated.revision })
  return snapshot(root, projectId, sceneId, colors, updated, linkedCanvas)
}

const adoptSchema = z.object({ projectId: id, canvasId: id, sceneId: id, slot: z.enum(['A', 'B']),
  expectedRevision: z.number().int().nonnegative(), url: z.string().min(1).max(16384), renderedLocalPrompt: z.string().min(1).max(100000).optional() }).strict()

/** Only already localized images may become production references. Never download a remote result again. */
export async function adoptSceneBlockingImage(root: string, input: SceneBlockingAdopt): Promise<SceneBlockingSnapshot> {
  const { projectId, canvasId, sceneId, slot, expectedRevision, url, renderedLocalPrompt } = adoptSchema.parse(input)
  const state = inspectSceneBlocking(root, { projectId, canvasId })
  if (state.sceneId !== sceneId) throw new Error('生成结果与本场画布不匹配。')
  let source: string | null = null
  if (url.startsWith('oxlyc-local://asset/')) {
    const { absolutePathFromLocalAssetUrl } = await import('../assets/localAssetFile')
    source = absolutePathFromLocalAssetUrl(url, projectId)
  } else if (/^https?:\/\//i.test(url)) {
    const { findProjectAssetPathByOriginalUrl } = await import('../assets/projectAssetStore')
    source = findProjectAssetPathByOriginalUrl(projectId, url)
  }
  if (!source) throw new Error('项目内尚无此图片结果，请先完成素材归档。')
  const file = assertInsideWorkspace(fs.realpathSync.native(root), fs.realpathSync.native(source))
  const stat = fs.statSync(file)
  if (!stat.isFile() || stat.size > byteLimit) throw new Error('站位图片无效或超过 32 MB。')
  const bytes = fs.readFileSync(file)
  const mime = sniffMediaContentType(bytes.subarray(0, 64))
  if (!mime || !hasRasterPayload(mime, bytes)) throw new Error('此生成结果不是支持的站位图片。')
  if (renderedLocalPrompt) {
    const { previewLocalBlockingDraft } = await import('./prepare')
    const preview = previewLocalBlockingDraft(root, projectId, sceneId)
    const draft = preview[slot]
    if (preview.revision !== expectedRevision || !draft || draft.prompt !== renderedLocalPrompt) {
      throw new Error('本场绘图提示词已更新，生成结果保留在画布节点。')
    }
    return commitSceneBlocking(root, { projectId, sceneId, expectedRevision, expectedColors: preview.colors,
      patch: { canvasId, [slot]: { ...draft, promptOrigin: 'local' } } }, { [slot]: bytes }, preview.roleIds)
  }
  return commitSceneBlocking(root, { projectId, sceneId, expectedRevision, patch: { canvasId } }, { [slot]: bytes })
}
