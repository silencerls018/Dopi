import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { z } from 'zod'
import { localAssetUrl } from '../assets/assetPaths'
import { resolveWorkspaceRelativePath } from '../workspace/workspacePaths'
import { dramaImageKey, maxDramaImageBytes, readDramaDocument, saveDramaImage, writeDramaDocument, type DramaImageRef } from './libraryStore'

export const archiveByteLimit = 384 * 1024 * 1024
// A verified original report alone can reach 24 MB, in addition to its script, JSON and canvas layer.
const manifestByteLimit = 64 * 1024 * 1024
const entryLimit = 10001
const mediaFolder = '.oxlyc/drama-media/'
const imageName = /^[a-f0-9]{64}\.(png|jpg|gif|webp|avif|bmp)$/
const str = z.string()
const strings = z.array(str)
const identifier = str.min(1).refine(s => !(s in Object.prototype))
const librarySchema = z.object({
  version: z.literal(1), title: str, scenes: z.array(z.object({ id: identifier, name: str, fragments: strings })),
  supplements: z.array(z.object({ assetId: identifier, sceneId: identifier, category: z.enum(['character', 'scene', 'prop']),
    name: str.min(1), quote: str.optional(), reason: str.optional() })).optional(),
  todos: strings.optional(), identityIssues: strings.optional(),
  cast: z.array(z.object({ key: str, name: str, type: str })).optional(),
  characterRelations: z.array(z.object({ from: str, to: str, label: str, sceneId: str, quote: str })).optional(),
  identityRules: z.array(z.union([
    z.object({ kind: z.enum(['merge', 'separate']), sourceId: identifier, targetId: identifier }),
    z.object({ kind: z.literal('split'), sourceId: identifier, targetId: identifier, name: str, editPrompt: str, uses: strings }),
  ])).optional(),
  assets: z.array(z.object({
    id: identifier, category: z.enum(['character', 'scene', 'prop']), canonicalName: str, name: str,
    prompt: str, sourcePrompt: str, sourceName: str, subject: str, subjectId: str, variant: str, scope: str,
    propProduction: z.object({ status: z.enum(['review', 'independent']), reason: str, decision: z.enum(['independent', 'integrated']).optional(), hostId: identifier.optional() }).optional(),
    writingProfile: z.object({ mode: z.enum(['builtin', 'external']), source: str, fingerprint: str }).optional(),
    isLead: z.boolean(), archived: z.boolean(), states: z.array(z.object({ label: str, scenes: strings })),
    dependencies: z.array(z.object({ sourceId: identifier.nullable(), sourceName: str, editPrompt: str, editKind: z.literal('wardrobe').optional() })),
    usages: z.array(z.object({ sceneId: identifier, sceneName: str, fragment: str, roleKey: str, roleName: str, fit: str, state: str, quote: str.optional() })),
  })),
})
const imageSchema = z.object({ mediaKey: str.min(1), name: str })
const recordSchema = z.object({
  selected: imageSchema.optional(), provisional: imageSchema.optional(), history: z.array(imageSchema), externalReferences: z.record(imageSchema).optional(),
  turnaroundSources: z.record(str.min(1)).optional(),
  editedPrompts: z.record(z.object({ prompt: str.min(1), negativePrompt: str.optional() })).optional(),
  sourcesByImage: z.record(z.array(z.object({sourceId: identifier.nullable(), sourceName: str, mediaKey: str, pinned: z.literal(true).optional(), role: z.literal('outfit').optional()}))).optional(),
  writingByImage: z.record(z.object({
    prompt: str, negativePrompt: str.optional(), skillNegativePrompt: str.nullable().optional(),
    inputHash: str.optional(), promptSkillId: str.optional(),
    editedFrom: z.object({ mode: z.enum(['external', 'builtin']), source: str, fingerprint: str }).optional(),
    promptLanguage: z.enum(['zh', 'en']).optional(),
    profile: z.object({ mode: z.enum(['external', 'builtin', 'asset']), source: str, fingerprint: str }),
  })).optional(),
})
const workspaceSchema = z.object({
  version: z.literal(1), library: librarySchema, layout: z.record(z.object({ x: z.number().finite(), y: z.number().finite() })),
  imagePromptLanguage: z.enum(['en', 'zh']).optional(),
  generation: z.record(recordSchema),
  importedScript: str.optional(),
  reportNodeRemoved: z.boolean().optional(),
  appliedAnalysisTasks: strings.optional(),
  referenceHtml: z.object({name: str, html: str}).optional(),
  skillSource: z.object({ skillId: str, version: str, sha256: str, promptSource: str, promptSkillId: str.optional(), raw: z.record(z.unknown()),
    script: str, sourceChecked: z.boolean(), html: str }).optional(),
})
type BackupWorkspace = z.infer<typeof workspaceSchema>
type ImageSpec = z.infer<typeof imageSchema>

function imageFile(key: string) {
  const name = key.slice(mediaFolder.length)
  if (!key.startsWith(mediaFolder) || !imageName.test(name)) throw new Error('备份中的图片标识无效')
  return name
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
      sourcesByImage: record.sourcesByImage, writingByImage: record.writingByImage, turnaroundSources: record.turnaroundSources, editedPrompts: record.editedPrompts }]
  }))
  return { ...doc, generation }
}

function digest(bytes: Uint8Array) { return createHash('sha256').update(bytes).digest('hex') }

/** Only selected, candidate and source images are carried. Volatile provider receipts never leave the project. */
export function buildDramaBackup(root: string, projectId: string): Uint8Array {
  const snapshot = readDramaDocument(root, projectId)
  if (!snapshot.document) throw new Error('当前项目没有可导出的剧集资产库')
  const files: Record<string, Uint8Array> = Object.create(null)
  let total = 0, count = 1
  const doc = transformImages(workspaceSchema.parse(snapshot.document), ref => {
    const name = imageFile(ref.mediaKey)
    const entry = 'media/' + name
    if (!files[entry]) {
      const file = resolveWorkspaceRelativePath(root, ref.mediaKey)
      const stat = fs.statSync(file)
      total += stat.size
      if (!stat.isFile() || stat.size > maxDramaImageBytes || total > archiveByteLimit || ++count > entryLimit) throw new Error('资产备份超过大小或图片数量上限')
      const bytes = fs.readFileSync(file)
      if (digest(bytes) !== name.split('.')[0]) throw new Error('项目图片内容已损坏：' + ref.name)
      files[entry] = bytes
    }
    return { name: ref.name, mediaKey: ref.mediaKey }
  })
  files['manifest.json'] = strToU8(JSON.stringify({ format: 'dopi-drama-assets', version: 1, document: doc }))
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
    if (entry.name !== 'manifest.json' && (!entry.name.startsWith('media/') || !imageName.test(entry.name.slice(6)))) throw new Error('备份包含未知文件')
    if (names.has(entry.name) || names.size >= entryLimit) throw new Error('备份条目重复或数量过多')
    names.add(entry.name)
    total += entry.originalSize
    if (entry.compression !== 0 || entry.size !== entry.originalSize || entry.size > limit || total > archiveByteLimit) throw new Error('备份压缩格式或展开体积无效')
    return true
  } })
  const manifest = files['manifest.json'] && JSON.parse(strFromU8(files['manifest.json']))
  if (manifest?.format !== 'dopi-drama-assets' || manifest.version !== 1) throw new Error('请选择 Dopi 剧集资产库备份')
  const used = new Set<string>()
  const doc = transformImages(workspaceSchema.parse(manifest.document), ref => {
    const name = imageFile(ref.mediaKey)
    const image = files['media/' + name]
    if (!used.has(name) && (!image || dramaImageKey(image) !== ref.mediaKey)) throw new Error('备份图片丢失或校验失败：' + ref.name)
    used.add(name)
    return { ...ref, projectId, url: localAssetUrl(projectId, ref.mediaKey) }
  })
  if (used.size !== names.size - 1) throw new Error('备份包含未引用的图片')
  // Complete validation precedes the document commit; remove only files created by this operation on failure.
  const created: string[] = []
  try {
    for (const name of used) {
      const key = mediaFolder + name
      const target = resolveWorkspaceRelativePath(root, key)
      const exists = fs.existsSync(target)
      if (exists && (fs.statSync(target).size !== files['media/' + name].length || digest(fs.readFileSync(target)) !== name.split('.')[0])) {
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
