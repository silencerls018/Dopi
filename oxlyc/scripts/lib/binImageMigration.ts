import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { extensionFromMime, localAssetUrl, stableAssetId } from '../../electron/assets/assetPaths'
import { sniffMediaContentType } from '../../electron/assets/sniffMediaContentType'
import { ASSET_ALIASES_FILE, assetAliasReplacements, readAssetPathAliases, rewriteAssetReferences, type AssetPathAliases } from '../../electron/assets/assetPathAliases'
import { resolveWorkspaceRelativePath } from '../../electron/workspace/workspacePaths'
import { writeJsonFileAtomic } from '../../electron/jsonFile'
import { findCollapsedImageBatchUrl } from '../../src/workbench/generationCanvas/runner/imageBatchIdentityRecovery'
import type { GenerationNodeResult } from '../../src/workbench/generationCanvas/model/generationCanvasTypes'

type Move = { from: string; to: string; sha256: string; bytes: number; contentType: string; metaSha256?: string }
type Edit = { relative: string; beforeSha256: string | null; value: unknown }
export type ProjectMigration = { root: string; id: string; name: string; moves: Move[]; edits: Edit[]; skipped: string[]; repairedResults: number }
export type MigrationPlan = { version: 1; projects: ProjectMigration[] }
const digest = (value: Buffer | string) => crypto.createHash('sha256').update(value).digest('hex')
const fileHash = (file: string) => digest(fs.readFileSync(file))
const readJson = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8'))
const relative = (root: string, file: string) => path.relative(root, file).split(path.sep).join('/')

function assetFiles(root: string): string[] {
  const out: string[] = []
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isSymbolicLink() || ['.oxlyc', '.git', 'node_modules'].includes(entry.name)) continue
      const file = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(file)
      else if (entry.isFile()) out.push(file)
    }
  }
  walk(root)
  return out
}

/** Only repair the proven batch collapse, and only when its exact original is already local. */
function recoverBatchResults(input: unknown, project: ProjectMigration, originals: Map<string, string>): unknown {
  if (!input || typeof input !== 'object') return input
  if (Array.isArray(input)) return input.map(item => recoverBatchResults(item, project, originals))
  const record = input as Record<string, unknown>
  let next = record
  if (typeof record.id === 'string' && record.type === 'image') {
    const expected = findCollapsedImageBatchUrl(record as GenerationNodeResult)
    const file = expected && originals.get(expected)
    if (file) {
      next = { ...record, url: localAssetUrl(project.id, file), providerUrl: expected, assetId: stableAssetId(project.id, file) }
      project.repairedResults++
    }
  }
  return Object.fromEntries(Object.entries(next).map(([key, value]) => [key, recoverBatchResults(value, project, originals)]))
}

/** Offline plan: reads only. Include every project to catch cross-project references. */
export function planBinImageMigration(roots: string[], skipIds: ReadonlySet<string> = new Set()): MigrationPlan {
  const projects: ProjectMigration[] = []
  const aliasesByRoot = new Map<string, AssetPathAliases>()
  const originalsByRoot = new Map<string, Map<string, string>>()
  const globalReplacements = new Map<string, string>()
  for (const candidate of roots) {
    const root = fs.realpathSync(candidate)
    const manifest = readJson(resolveWorkspaceRelativePath(root, '.oxlyc/project.json'))
    if (skipIds.has(manifest.id)) continue
    const project: ProjectMigration = { root, id: manifest.id, name: manifest.name, moves: [], edits: [], skipped: [], repairedResults: 0 }
    const files = assetFiles(root)
    const originals = new Map<string, string>()
    // Ambiguous originalUrl metadata is deliberately not used for identity recovery.
    const ambiguous = new Set<string>()
    for (const file of files.filter(file => file.endsWith('.meta'))) {
      const source = file.slice(0, -5)
      if (!fs.existsSync(source)) continue
      const meta = readJson(file)
      if (typeof meta.originalUrl === 'string') {
        if (originals.has(meta.originalUrl)) ambiguous.add(meta.originalUrl)
        else originals.set(meta.originalUrl, relative(root, source))
      }
    }
    for (const url of ambiguous) originals.delete(url)
    originalsByRoot.set(root, originals)
    const aliases: AssetPathAliases = readAssetPathAliases(root) ?? { version: 1, projectId: project.id, paths: {} }
    if (aliases.projectId !== project.id) throw new Error(`Alias project mismatch: ${root}`)
    // Never silently replace an existing malformed alias ledger.
    if (fs.existsSync(path.join(root, ASSET_ALIASES_FILE)) && !readAssetPathAliases(root)) throw new Error(`Invalid aliases: ${root}`)
    const paths = { ...aliases.paths }
    const reserved = new Set<string>()
    for (const file of files.filter(file => /\.bin$/i.test(file))) {
      const from = relative(root, file)
      resolveWorkspaceRelativePath(root, from)
      const bytes = fs.readFileSync(file)
      const contentType = sniffMediaContentType(bytes.subarray(0, 4096))
      if (!contentType?.startsWith('image/')) { project.skipped.push(from); continue }
      const extension = extensionFromMime(contentType)
      const base = from.slice(0, -4)
      let to = `${base}.${extension}`, suffix = 0
      // Never overwrite an existing file or its sidecar, even if image bytes match.
      while (reserved.has(to.toLowerCase()) || fs.existsSync(path.join(root, to)) || fs.existsSync(path.join(root, to + '.meta'))) to = `${base}-recovered-${++suffix}.${extension}`
      if (paths[from]) throw new Error(`Incomplete previous migration: ${file}`)
      reserved.add(to.toLowerCase())
      paths[from] = to
      project.moves.push({ from, to, sha256: digest(bytes), bytes: bytes.length, contentType,
        ...(fs.existsSync(file + '.meta') ? { metaSha256: fileHash(file + '.meta') } : {}) })
    }
    aliasesByRoot.set(root, { ...aliases, paths })
    for (const [key, value] of assetAliasReplacements(root, { ...aliases, paths })) {
      if (key.startsWith('oxlyc-local://') || key.startsWith('asset-') || path.isAbsolute(key)) globalReplacements.set(key, value)
    }
    projects.push(project)
  }
  for (const project of projects) {
    const aliases = aliasesByRoot.get(project.root)!
    const replacements = new Map([...globalReplacements, ...assetAliasReplacements(project.root, aliases)])
    for (const relative of ['.oxlyc/project.json', '.oxlyc/project.backup.json', '.oxlyc/folders.json']) {
      const file = resolveWorkspaceRelativePath(project.root, relative)
      if (!fs.existsSync(file)) continue
      const before = fs.readFileSync(file)
      const value = readJson(file)
      const repaired = recoverBatchResults(value, project, originalsByRoot.get(project.root)!)
      const after = rewriteAssetReferences(repaired, replacements)
      if (JSON.stringify(value) !== JSON.stringify(after)) project.edits.push({ relative, beforeSha256: digest(before), value: after })
    }
    if (project.moves.length) {
      const aliasFile = path.join(project.root, ASSET_ALIASES_FILE)
      project.edits.unshift({ relative: ASSET_ALIASES_FILE, beforeSha256: fs.existsSync(aliasFile) ? fileHash(aliasFile) : null, value: aliases })
    }
  }
  return { version: 1, projects }
}

export function migrationSummary(plan: MigrationPlan) {
  return plan.projects.filter(p => p.moves.length || p.edits.length || p.skipped.length).map(p => ({ id: p.id, name: p.name, images: p.moves.length,
    bytes: p.moves.reduce((n, m) => n + m.bytes, 0), metadataFiles: p.edits.length, repairedResultOccurrences: p.repairedResults,
    skippedNonImages: p.skipped.length, formats: Object.fromEntries([...new Set(p.moves.map(m => m.contentType))].map(type => [type, p.moves.filter(m => m.contentType === type).length])) }))
}

/** Caller must close the corresponding projects first. New assets and backups precede every metadata write. */
export function applyBinImageMigration(plan: MigrationPlan, backupDirectory: string): void {
  const backupRoot = path.resolve(backupDirectory)
  if (fs.existsSync(backupRoot)) throw new Error(`Backup already exists: ${backupRoot}`)
  for (const project of plan.projects) {
    if (backupRoot === project.root || backupRoot.startsWith(project.root + path.sep)) throw new Error('Backup must be outside project')
  }
  const verifyUnchanged = () => {
    for (const project of plan.projects) {
      for (const move of project.moves) {
        const source = resolveWorkspaceRelativePath(project.root, move.from)
        if (fileHash(source) !== move.sha256 || (move.metaSha256 && fileHash(source + '.meta') !== move.metaSha256)) throw new Error(`Source changed: ${source}`)
      }
      for (const edit of project.edits) {
        const file = resolveWorkspaceRelativePath(project.root, edit.relative)
        if ((fs.existsSync(file) ? fileHash(file) : null) !== edit.beforeSha256) throw new Error(`Project changed; close it and replan: ${file}`)
      }
    }
  }
  verifyUnchanged()
  fs.mkdirSync(backupRoot, { recursive: true })
  // Contains exact pre-write hashes, destinations, and prepared metadata for audit/recovery.
  writeJsonFileAtomic(path.join(backupRoot, 'plan.json'), plan)
  const copyExclusive = (source: string, destination: string) => {
    fs.mkdirSync(path.dirname(destination), { recursive: true })
    fs.copyFileSync(source, destination, fs.constants.COPYFILE_EXCL)
    if (fileHash(source) !== fileHash(destination)) throw new Error(`Copy verification failed: ${destination}`)
  }
  for (const [index, project] of plan.projects.entries()) {
    const directory = path.join(backupRoot, `project-${index}`)
    for (const move of project.moves) {
      const source = resolveWorkspaceRelativePath(project.root, move.from)
      copyExclusive(source, path.join(directory, move.from))
      if (move.metaSha256) copyExclusive(source + '.meta', path.join(directory, move.from + '.meta'))
      const target = resolveWorkspaceRelativePath(project.root, move.to)
      copyExclusive(source, target)
      if (move.metaSha256) copyExclusive(source + '.meta', target + '.meta')
    }
    for (const edit of project.edits) {
      if (edit.beforeSha256) copyExclusive(resolveWorkspaceRelativePath(project.root, edit.relative), path.join(directory, edit.relative))
    }
  }
  // Abort before writing metadata if an open window saved during the copy phase.
  verifyUnchanged()
  const written: Array<{ file: string; value: string }> = []
  try {
    for (const project of plan.projects) for (const edit of project.edits) {
      const file = resolveWorkspaceRelativePath(project.root, edit.relative)
      if ((fs.existsSync(file) ? fileHash(file) : null) !== edit.beforeSha256) throw new Error(`Concurrent save: ${file}`)
      writeJsonFileAtomic(file, edit.value)
      written.push({ file, value: JSON.stringify(edit.value) })
    }
    for (const { file, value } of written) if (JSON.stringify(readJson(file)) !== value) throw new Error(`Metadata verification failed: ${file}`)
    for (const project of plan.projects) for (const move of project.moves) {
      if (fileHash(resolveWorkspaceRelativePath(project.root, move.to)) !== move.sha256) throw new Error(`Image verification failed: ${move.to}`)
    }
  } catch (error) {
    // Both old and new assets remain available. Never delete a source after a failed commit.
    writeJsonFileAtomic(path.join(backupRoot, 'status.json'), { status: 'incomplete-originals-retained', message: String(error) })
    throw error
  }
  for (const project of plan.projects) for (const move of project.moves) {
    const source = resolveWorkspaceRelativePath(project.root, move.from)
    // Exact, validated files only. Backups and all image hashes are verified first.
    if (fileHash(source) !== move.sha256) throw new Error(`Source changed before retirement: ${source}`)
    if (move.metaSha256 && fileHash(source + '.meta') !== move.metaSha256) throw new Error(`Sidecar changed: ${source}`)
    fs.unlinkSync(source)
    if (move.metaSha256) fs.unlinkSync(source + '.meta')
  }
  writeJsonFileAtomic(path.join(backupRoot, 'status.json'), { status: 'complete', completedAt: new Date().toISOString(), summary: migrationSummary(plan) })
}
