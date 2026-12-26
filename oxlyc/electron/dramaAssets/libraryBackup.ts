import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { z } from 'zod'
import { readVisualProfile } from '../shared/drama/visualProfile'
import { localAssetUrl } from '../assets/assetPaths'
import { dramaAuxiliaryImageFiles } from '../shared/drama/auxiliaryImageFiles'
import { dramaReservedAssetNames, namedDramaImages } from '../shared/drama/imageVersions'
import { isDramaImageKey } from '../shared/drama/managedImageKey'
import { resolveWorkspaceRelativePath } from '../workspace/workspacePaths'
import { dramaImageFilename, dramaImageFileStem, isBackupImageFilename } from './imageFileNames'
import { dramaImageKey, maxDramaImageBytes, readDramaDocument, saveDramaImage, writeDramaDocument, type DramaImageRef } from './libraryStore'

export const archiveByteLimit = 384 * 1024 * 1024
// A verified original report alone can reach 24 MB, in addition to its script, JSON and canvas layer.
const manifestByteLimit = 64 * 1024 * 1024
const entryLimit = 10001
const mediaFolder = '.oxlyc/drama-media/'
const str = z.string()
const strings = z.array(str)
const identifier = str.min(1).refine(s => !(s in Object.prototype))
const visualProfile = z.unknown().transform(readVisualProfile).optional()
const librarySchema = z.object({
  visualProfile,
  version: z.literal(1), title: str, scenes: z.array(z.object({ id: identifier, name: str, fragments: strings, manual: z.literal(true).optional() })),
  supplements: z.array(z.object({ assetId: identifier, sceneId: identifier.nullable(), category: z.enum(['character', 'scene', 'prop']),
    name: str.min(1), quote: str.optional(), reason: str.optional(), lookOfId: identifier.optional(),
    lookKind: z.enum(['outfit', 'state']).optional(), variant: str.optional(),
    manualScene: z.object({ id: identifier, name: str.min(1) }).optional() })).optional(),
  todos: strings.optional(), identityIssues: strings.optional(),
  cast: z.array(z.object({ key: str, name: str, type: str, intro: str.optional(), occupation: str.optional(),
    faction: str.optional(), ageStage: str.optional(), identityFeatures: str.optional() })).optional(),
  characterRelations: z.array(z.object({ from: str, to: str, label: str, sceneId: str, quote: str,
    direction: z.enum(['directed', 'mutual']).optional() })).optional(),
  identityRules: z.array(z.union([
    z.object({ kind: z.enum(['merge', 'separate']), sourceId: identifier, targetId: identifier }),
    z.object({ kind: z.literal('split'), sourceId: identifier, targetId: identifier, name: str, editPrompt: str, uses: strings }),
  ])).optional(),
  assets: z.array(z.object({
    visualProfile, ageStage: str.optional(), identityFeatures: str.optional(),
    id: identifier, category: z.enum(['character', 'scene', 'prop']), canonicalName: str, name: str, referenceAliases: strings.optional(),
    prompt: str, sourcePrompt: str, sourceName: str, subject: str, subjectId: str, variant: str, scope: str, productionNote: str.optional(),
    studio: z.object({
      choices: z.record(identifier, str),
      texts: z.record(identifier, z.object({ skill: str, state: str, label: str, text: str, structured: z.boolean(), negative: str.optional() })),
    }).optional(),
    outfitSuggestions: strings.optional(),
    propProduction: z.object({ status: z.enum(['review', 'independent']), reason: str, decision: z.enum(['independent', 'integrated']).optional(), hostId: identifier.optional() }).optional(),
    writingProfile: z.object({ mode: z.enum(['builtin', 'external']), source: str, fingerprint: str, promptSkillId: str.optional() }).optional(),
    importedWritingProfile: z.object({ mode: z.enum(['builtin', 'external']), source: str, fingerprint: str, promptSkillId: str.optional() }).optional(),
    statePrompts: z.array(z.object({ label: str.min(1), prompt: str.min(1), negativePrompt: str.optional(),
      editPrompt: str.optional(), promptLanguage: z.enum(['zh', 'en']).optional() })).optional(),
    isLead: z.boolean(), archived: z.boolean(), userDeleted: z.literal(true).optional(), states: z.array(z.object({ label: str, scenes: strings })),
    dependencies: z.array(z.object({ sourceId: identifier.nullable(), sourceName: str, editPrompt: str, editKind: z.literal('wardrobe').optional() })),
    usages: z.array(z.object({ sceneId: identifier, sceneName: str, fragment: str, roleKey: str, roleName: str, fit: str, state: str, quote: str.optional() })),
  })),
})
const imageSchema = z.object({ mediaKey: str.min(1), name: str })
const imageWritingSchema = z.object({
  prompt: str, negativePrompt: str.optional(), skillNegativePrompt: str.nullable().optional(),
  inputHash: str.optional(), promptSkillId: str.optional(),
  editedFrom: z.object({ mode: z.enum(['external', 'builtin']), source: str, fingerprint: str, promptSkillId: str.optional() }).optional(),
  promptLanguage: z.enum(['zh', 'en']).optional(), verbatimPromptFields: z.literal(true).optional(),
  profile: z.object({ mode: z.enum(['external', 'builtin', 'asset']), source: str, fingerprint: str, promptSkillId: str.optional() }),
})
const recordSchema = z.object({
  finalDemoted: z.literal(true).optional(),
  selected: imageSchema.optional(), provisional: imageSchema.optional(), history: z.array(imageSchema), externalReferences: z.record(imageSchema).optional(),
  turnaroundSources: z.record(str.min(1)).optional(),
  editedPrompts: z.record(z.object({ prompt: str.min(1), negativePrompt: str.optional() })).optional(),
  sourcesByImage: z.record(z.array(z.object({sourceId: identifier.nullable(), sourceName: str, mediaKey: str, pinned: z.literal(true).optional(), role: z.literal('outfit').optional()}))).optional(),
  writingByImage: z.record(imageWritingSchema).optional(),
})
// An empty string is an explicit edit. Keep drafts separate from Skill outputs and image receipts.
const promptFields = z.object({ prompt: str, negativePrompt: str })
const generationTextDraftSchema = z.object({
  subjectId: str, direction: str.optional(), directionNeedsBase: z.boolean().optional(), selection: str.optional(),
  assetPrompt: z.object({ text: str, source: str }).optional(),
  versions: z.record(z.object({ source: str, prompt: str, negativePrompt: str.optional() })).optional(),
  retouch: z.record(str).optional(),
  outfitPhotoNotes: z.record(str).optional(),
  savedPrompts: z.record(z.object({
    signature: str, active: z.enum(['zh', 'en']),
    versions: z.object({ zh: promptFields.optional(), en: promptFields.optional() }),
  })).optional(),
})
const workspaceSchema = z.object({
  version: z.literal(1), library: librarySchema, layout: z.record(z.object({ x: z.number().finite(), y: z.number().finite() })),
  imagePromptLanguage: z.enum(['en', 'zh']).optional(),
  preparedImageWriting: z.record(imageWritingSchema).optional(),
  preparedImageWritingBySkill: z.record(z.record(imageWritingSchema)).optional(),
  generationTextDrafts: z.record(identifier, generationTextDraftSchema).optional(),
  generation: z.record(recordSchema),
  importedScript: str.optional(),
  importedBreakdown: z.boolean().optional(),
  reportNodeRemoved: z.boolean().optional(),
  appliedAnalysisTasks: strings.optional(),
  referenceHtml: z.object({name: str, html: str}).optional(),
  skillSource: z.object({ skillId: str, version: str, sha256: str, promptSource: str, promptSkillId: str.optional(), raw: z.record(z.unknown()),
    script: str, sourceChecked: z.boolean(), html: str }).optional(),
})
type BackupWorkspace = z.infer<typeof workspaceSchema>
type ImageSpec = z.infer<typeof imageSchema>

function imageFile(key: string) {
  if (!isDramaImageKey(key)) throw new Error('备份中的图片标识无效')
  return key.slice(mediaFolder.length)
}

function transformImages(doc: BackupWorkspace, map: (ref: ImageSpec) => DramaImageRef | ImageSpec) {
  const assets = new Set(doc.library.assets.map(asset => asset.id))
  if (assets.size !== doc.library.assets.length) throw new Error('备份中的资产编号重复')
  const generation = Object.fromEntries(Object.entries(doc.generation).map(([id, record]) => {
    if (!assets.has(id)) throw new Error('候选图缺少对应资产')
    const selected = record.selected && map(record.selected)
    const provisional = record.provisional && map(record.provisional)
    const history = record.history.map(map)
    // A sheet and its source can outlive the history selection. Archive both bytes so that
    // after import the original can still be opened or used to prepare another sheet.
    const known = new Set([selected, provisional, ...history].map(ref => ref?.mediaKey))
    for (const [sheet, source] of Object.entries(record.turnaroundSources ?? {})) {
      for (const [key, name] of [[source, '三视图底图'], [sheet, '角色三视图']]) {
        if (!known.has(key)) { history.push(map({ mediaKey: key, name })); known.add(key) }
      }
    }
    const externalReferences = Object.fromEntries(Object.entries(record.externalReferences || {}).map(([name, ref]) => [name, map(ref)]))
    // A one-off uploaded portrait may never appear in any asset's own image history.
    for (const sources of Object.values(record.sourcesByImage ?? {})) {
      for (const source of sources) if (source.pinned) map({ mediaKey: source.mediaKey, name: source.sourceName })
    }
    return [id, { status: selected ? 'ready' : history.length ? 'review' : 'idle', selected, provisional, history, externalReferences,
      ...(!selected && record.finalDemoted && { finalDemoted: true }),
      sourcesByImage: record.sourcesByImage, writingByImage: record.writingByImage, turnaroundSources: record.turnaroundSources, editedPrompts: record.editedPrompts }]
  }))
  return { ...doc, generation }
}

function digest(bytes: Uint8Array) { return createHash('sha256').update(bytes).digest('hex') }

function archiveLabels(doc: BackupWorkspace, projectId: string) {
  const labels = new Map<string, { name: string; priority: number }>()
  const add = (key: string, name: string, priority: number) => {
    if ((labels.get(key)?.priority ?? -1) < priority) labels.set(key, { name, priority })
  }
  const reserved = dramaReservedAssetNames(doc.library.assets)
  const located = (ref: ImageSpec) => ({ ...ref, projectId, url: localAssetUrl(projectId, ref.mediaKey) })
  for (const asset of doc.library.assets) {
    const record = doc.generation[asset.id]
    if (!record) continue
    const versions = namedDramaImages(asset.name, { turnaroundSources: record.turnaroundSources,
      selected: record.selected && located(record.selected), provisional: record.provisional && located(record.provisional),
      history: record.history.map(located) }, reserved)
    for (const version of versions) add(version.image.mediaKey, version.name, version.current ? 2 : 1)
    for (const ref of dramaAuxiliaryImageFiles(asset.name, record)) add(ref.mediaKey, ref.name, 0)
  }
  return labels
}

const portableName = (name: string) => name.normalize('NFC').toUpperCase()

/** Only selected, candidate and source images are carried. Volatile provider receipts never leave the project. */
export function buildDramaBackup(root: string, projectId: string): Uint8Array {
  const snapshot = readDramaDocument(root, projectId)
  if (!snapshot.document) throw new Error('当前项目没有可导出的剧集资产库')
  const files: Record<string, Uint8Array> = Object.create(null)
  const workspace = workspaceSchema.parse(snapshot.document)
  const labels = archiveLabels(workspace, projectId)
  const mediaFiles = new Map<string, string>()
  const occupied = new Set<string>()
  let total = 0, count = 1
  const doc = transformImages(workspace, ref => {
    imageFile(ref.mediaKey)
    if (!mediaFiles.has(ref.mediaKey)) {
      const file = resolveWorkspaceRelativePath(root, ref.mediaKey)
      const stat = fs.lstatSync(file)
      total += stat.size
      if (!stat.isFile() || stat.size > maxDramaImageBytes || total > archiveByteLimit || ++count > entryLimit) throw new Error('资产备份超过大小或图片数量上限')
      const bytes = fs.readFileSync(file)
      if (dramaImageKey(bytes) !== ref.mediaKey) throw new Error('项目图片内容已损坏：' + ref.name)
      const stem = dramaImageFileStem(labels.get(ref.mediaKey)?.name || ref.name)
      let index = 0, name = dramaImageFilename(ref.mediaKey, stem, index)
      while (occupied.has(portableName(name))) name = dramaImageFilename(ref.mediaKey, stem, ++index)
      occupied.add(portableName(name))
      mediaFiles.set(ref.mediaKey, name)
      files['media/' + name] = bytes
    }
    return { name: ref.name, mediaKey: ref.mediaKey }
  })
  files['manifest.json'] = strToU8(JSON.stringify({ format: 'dopi-drama-assets', version: 2, mediaFiles: Object.fromEntries(mediaFiles), document: doc }))
  if (files['manifest.json'].length > manifestByteLimit || total + files['manifest.json'].length > archiveByteLimit) throw new Error('资产备份超过体积上限')
  // Images are already compressed. STORE keeps restoration size predictable before extraction.
  const bytes = zipSync(files, { level: 0 })
  if (bytes.length > archiveByteLimit) throw new Error('资产备份超过 384 MB')
  return bytes
}

export function restoreDramaBackup(root: string, projectId: string, bytes: Uint8Array) {
  if (readDramaDocument(root, projectId).document !== null) throw new Error('备份只能恢复到空资产库')
  if (bytes.length > archiveByteLimit) throw new Error('资产备份超过 384 MB')
  const names = new Set<string>()
  let total = 0
  const files = unzipSync(bytes, { filter: entry => {
    const limit = entry.name === 'manifest.json' ? manifestByteLimit : maxDramaImageBytes
    if (entry.name !== 'manifest.json' && (!entry.name.startsWith('media/') || !isBackupImageFilename(entry.name.slice(6)))) throw new Error('备份包含未知文件')
    const portable = portableName(entry.name)
    if (names.has(portable) || names.size >= entryLimit) throw new Error('备份条目重复或数量过多')
    names.add(portable)
    total += entry.originalSize
    if (entry.compression !== 0 || entry.size !== entry.originalSize || entry.size > limit || total > archiveByteLimit) throw new Error('备份压缩格式或展开体积无效')
    return true
  } })
  const manifest = files['manifest.json'] && JSON.parse(strFromU8(files['manifest.json']))
  if (manifest?.format !== 'dopi-drama-assets' || (manifest.version !== 1 && manifest.version !== 2)) throw new Error('请选择 Dopi 剧集资产库备份')
  const mediaFiles = new Map<string, string>()
  if (manifest.version === 2) {
    const mapping: unknown = manifest.mediaFiles
    if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping)) throw new Error('备份缺少图片索引')
    const entries = Object.entries(mapping)
    if (entries.length !== names.size - 1) throw new Error('备份图片索引数量不符')
    const mappedNames = new Set<string>()
    for (const [key, name] of entries) {
      if (!isDramaImageKey(key) || typeof name !== 'string' || !isBackupImageFilename(name) ||
          !name.endsWith(key.slice(key.lastIndexOf('.'))) || !Object.hasOwn(files, 'media/' + name) || mappedNames.has(name)) {
        throw new Error('备份图片索引无效')
      }
      mappedNames.add(name)
      mediaFiles.set(key, name)
    }
  }
  const used = new Map<string, string>()
  const doc = transformImages(workspaceSchema.parse(manifest.document), ref => {
    const original = imageFile(ref.mediaKey)
    if (!used.has(ref.mediaKey)) {
      const name = manifest.version === 1 ? original : mediaFiles.get(ref.mediaKey)
      const image = name && files['media/' + name]
      if (!name || !image || dramaImageKey(image) !== ref.mediaKey) throw new Error('备份图片丢失或校验失败：' + ref.name)
      used.set(ref.mediaKey, name)
    }
    return { ...ref, projectId, url: localAssetUrl(projectId, ref.mediaKey) }
  })
  if (used.size !== names.size - 1) throw new Error('备份包含未引用的图片')
  // Complete validation precedes the document commit; remove only files created by this operation on failure.
  const created: string[] = []
  try {
    for (const [key, name] of used) {
      const target = resolveWorkspaceRelativePath(root, key)
      const exists = fs.existsSync(target)
      if (exists && (fs.statSync(target).size !== files['media/' + name].length || digest(fs.readFileSync(target)) !== imageFile(key).split('.')[0])) {
        throw new Error('目标项目已存在同标识的损坏图片')
      }
      const ref = saveDramaImage(root, projectId, name, Buffer.from(files['media/' + name]))
      if (!exists && ref.mediaKey === key) created.push(target)
      if (ref.mediaKey !== key) throw new Error('图片格式与备份文件名不符')
    }
    const reply = writeDramaDocument(root, projectId, 0, doc)
    if (!reply.ok) throw new Error('项目资产库已在另一窗口更新')
    return reply.revision
  } catch (error) {
    for (const file of created) fs.rmSync(file, { force: true })
    throw error
  }
}
