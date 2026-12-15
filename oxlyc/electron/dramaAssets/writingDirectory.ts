import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { loadNativeSkillPackage, NATIVE_SKILL_LIMITS, writeSkillDirectory, type NativeSkillPackage } from '../ai/nativeCanvas/skillPackage'
import type { DramaWritingSkillInventory } from '../shared/dramaSkill'
import { readJsonFile, renameSyncWithRetry, writeJsonFileAtomic } from '../jsonFile'
import { getSettingsRoot } from '../settings/settingsRoot'
import { directorFolder, provisionDefaultWritingDirectory } from './defaultWritingSkill'

export type DirectoryWritingSkill = {
  id: string
  name: string
  description: string
  source: DramaWritingSkillInventory['entries'][number]['sourceType']
  fileName: string
}

const preferenceFile = () => path.join(getSettingsRoot(), 'drama-writing-directory.json')
const defaultRoot = () => path.resolve(getSettingsRoot(), 'writing-skills')
const removedFolder = '.removed-writing-skills'
const stagingPrefix = '.adding-writing-skill-'

export function getWritingDirectory(): string {
  const file = preferenceFile()
  if (fs.existsSync(file)) {
    const value = readJsonFile(file) as { directory?: unknown } | null
    if (typeof value?.directory !== 'string' || !path.isAbsolute(value.directory)) throw new Error('写词 Skill 目录配置无效，请重新选择目录。')
    if (path.relative(defaultRoot(), value.directory)) return value.directory
  }
  return provisionDefaultWritingDirectory(getSettingsRoot())
}

export function setWritingDirectory(directory: string): void {
  if (typeof directory !== 'string' || !path.isAbsolute(directory) || !fs.statSync(directory, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error('请选择一个现有的写词 Skill 目录。')
  }
  writeJsonFileAtomic(preferenceFile(), { directory: fs.realpathSync(directory) })
}

function legacySourceId(root: string, fileName: string): string {
  const file = path.resolve(root, fileName)
  const key = process.platform === 'win32' ? file.toLowerCase() : file
  return 'writing-dir:' + createHash('sha256').update(key).digest('hex')
}

export function isDirectoryWritingSkill(id: string): boolean {
  return typeof id === 'string' && /^writing-dir:[a-f0-9]{64}$/.test(id)
}

function sourceType(entry: Pick<fs.Dirent, 'isDirectory' | 'isFile'>, name: string): DirectoryWritingSkill['source'] | undefined {
  if (entry.isDirectory()) return 'folder'
  if (!entry.isFile()) return
  switch (path.extname(name).toLowerCase()) {
    case '.zip': return 'zip'
    case '.skill': return 'skill'
    case '.md': return 'markdown'
    case '.json': return 'json'
  }
}

function candidates(root: string) {
  if (!fs.existsSync(root)) return []
  const portable = path.relative(defaultRoot(), root) === ''
  return fs.readdirSync(root, { withFileTypes: true }).flatMap(entry => {
    if (entry.name === removedFolder || entry.name.startsWith(stagingPrefix)) return []
    const source = sourceType(entry, entry.name)
    if (!source || (source === 'folder' && !fs.existsSync(path.join(root, entry.name, 'SKILL.md')))) return []
    const id = portable
      ? 'writing-dir:' + createHash('sha256').update('default-writing-skills\0' + source + '\0' + entry.name).digest('hex')
      : legacySourceId(root, entry.name)
    return [{ id, source, fileName: entry.name }]
  })
}

type Candidate = Pick<DirectoryWritingSkill, 'id' | 'source' | 'fileName'>

function readPackage(root: string, item: Pick<Candidate, 'fileName'>): NativeSkillPackage {
  const pkg = loadNativeSkillPackage(path.join(root, item.fileName), { allowArchiveSidecars: true, allowNamedMarkdown: true })
  if (pkg.name === 'drama-master-table') throw new Error('全场次总表是拆解 Skill，请选择写词 Skill。')
  return pkg
}

export function listDirectoryWritingSkills(): DirectoryWritingSkill[] {
  const root = getWritingDirectory()
  return candidates(root).flatMap(item => {
    try {
      const { name, description } = readPackage(root, item)
      return [{ ...item, name, description }]
    } catch { return [] }
  }).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN') || a.fileName.localeCompare(b.fileName, 'zh-CN'))
}

function matchSource(root: string, id: string) {
  const portable = path.relative(defaultRoot(), root) === ''
  return candidates(root).find(candidate => candidate.id === id || (portable && legacySourceId(root, candidate.fileName) === id))
}

export function canonicalWritingSkillId(id: string): string {
  if (!isDirectoryWritingSkill(id)) return id
  return matchSource(getWritingDirectory(), id)?.id ?? id
}

export function readDirectoryWritingSkill(id: string): NativeSkillPackage {
  const root = getWritingDirectory()
  const item = matchSource(root, id)
  if (!item) throw new Error('所选写词 Skill 已移除或目录已更换，请重新选择。')
  return readPackage(root, item)
}

export function defaultDirectoryWritingSkillId(): string | undefined {
  const root = getWritingDirectory()
  const item = candidates(root).find(candidate => candidate.source === 'folder' && candidate.fileName === directorFolder)
  if (!item) return undefined
  try { readPackage(root, item); return item.id } catch { return undefined }
}

function writableRoot() {
  const root = path.resolve(getWritingDirectory())
  const stat = fs.lstatSync(root, { throwIfNoEntry: false })
  if (!stat?.isDirectory() || stat.isSymbolicLink()) throw new Error('当前写词目录已变化，请重新选择。')
  return root
}

function samePackage(left: NativeSkillPackage, right: NativeSkillPackage) {
  const files = new Map(right.files.map(file => [file.relativePath, file]))
  return left.files.length === files.size && left.files.every(file => {
    const other = files.get(file.relativePath)
    return other && !!other.executable === !!file.executable && Buffer.from(file.bytes).equals(other.bytes)
  })
}

/** Import into the configured collection. Existing files are never overwritten. */
export function importDirectoryWritingSkill(sourcePath: string): string {
  const root = writableRoot()
  const absolute = path.resolve(sourcePath), name = path.basename(absolute)
  const stat = fs.lstatSync(absolute)
  const kind = sourceType(stat, name)
  if (stat.isSymbolicLink() || !kind || name === removedFolder || name.startsWith(stagingPrefix) || !path.relative(root, absolute)) {
    throw new Error('请选择 Skill 文件夹、Markdown、.skill、ZIP 或 JSON 技能包。')
  }
  const existing = candidates(root).find(item => path.relative(absolute, path.join(root, item.fileName)) === '')
  if (existing) { readPackage(root, existing); return existing.id }
  const folder = kind === 'folder'
  const pkg = folder ? readPackage(path.dirname(absolute), { fileName: name }) : undefined
  if (!folder && stat.size > NATIVE_SKILL_LIMITS.archiveBytes) throw new Error('Skill 导入文件超过 32 MB 限制')
  const stage = fs.mkdtempSync(path.join(root, stagingPrefix))
  try {
    const staged = path.join(stage, name)
    if (pkg) {
      fs.mkdirSync(staged)
      writeSkillDirectory(staged, pkg.files)
    } else fs.copyFileSync(absolute, staged, fs.constants.COPYFILE_EXCL)
    const imported = pkg ?? readPackage(stage, { fileName: name })
    const extension = folder ? '' : path.extname(name)
    const base = extension ? name.slice(0, -extension.length) : name
    for (let i = 1; ; i++) {
      const fileName = i === 1 ? name : base + ' (' + i + ')' + extension
      const target = path.join(root, fileName)
      if (fs.lstatSync(target, { throwIfNoEntry: false })) {
        const candidate = candidates(root).find(item => item.fileName === fileName && item.source === kind)
        if (candidate) {
          try { if (samePackage(imported, readPackage(root, candidate))) return candidate.id }
          catch { /* Preserve a previously damaged or incompatible item with this name. */ }
        }
        continue
      }
      renameSyncWithRetry(staged, target)
      return candidates(root).find(item => item.fileName === fileName)!.id
    }
  } finally {
    if (path.dirname(stage) === root && path.basename(stage).startsWith(stagingPrefix)) fs.rmSync(stage, { recursive: true, force: true })
  }
}

function archiveDirectory(parent: string, name: string) {
  const dir = path.join(parent, name)
  fs.mkdirSync(dir, { recursive: true })
  const stat = fs.lstatSync(dir)
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('写词 Skill 归档目录无效。')
  return dir
}

export function removeDirectoryWritingSkill(id: string): void {
  const root = writableRoot(), item = matchSource(root, id)
  if (!item) throw new Error('所选写词 Skill 已移除或目录已更换。')
  readPackage(root, item)
  const archive = archiveDirectory(root, removedFolder)
  const history = archiveDirectory(archive, item.id.slice('writing-dir:'.length))
  if (!path.relative(defaultRoot(), root)) archiveDirectory(archive, legacySourceId(root, item.fileName).slice('writing-dir:'.length))
  const destination = archiveDirectory(history, randomUUID())
  fs.renameSync(path.join(root, item.fileName), path.join(destination, item.fileName))
}

export function wasDirectoryWritingSkillRemoved(id: string): boolean {
  if (!isDirectoryWritingSkill(id)) return false
  const root = getWritingDirectory()
  return fs.existsSync(path.join(root, removedFolder, id.slice('writing-dir:'.length))) && !matchSource(root, id)
}
