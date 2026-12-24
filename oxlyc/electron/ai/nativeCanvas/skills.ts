import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { bundledDramaSkillId } from '../../shared/dramaSkill'
import { readJsonFile, renameSyncWithRetry, writeJsonFileAtomic } from '../../jsonFile'
import type { NativeCanvasSkill } from '../../shared/nativeCanvas'
import { bundledOriginalSkillPath } from '../../dramaAssets/originalSkill'
import { getSettingsRoot } from '../../settings/settingsRoot'
import { describeNativeSkill, loadNativeSkillPackage, readSkillDirectory, type NativeSkillPackage } from './skillPackage'
import { isBoundWritingSkillId, resolveBoundWritingSkill } from './boundWritingSkills'

export type NativeCanvasSkillSummary = NativeCanvasSkill
// Retained only for already-authored messages/queues. General task guidance now
// supplies these basic instructions; they are no longer manual menu choices.
const LEGACY_BUILTINS = {
  'canvas-organize': `---
name: canvas-organize
description: 整理当前画布，归纳内容、创建节点与连线，并核对修改结果。
---
# 画布整理
先理解用户目标，读取当前绑定画布；需要修改已有节点时读取其完整内容。
保留用户原文和已完成的创作，除非用户明确要求改写。不要擅自修改台词、说话人或顺序。
使用实际提供的画布工具整理、分组、连线或添加节点，不要直接改写项目缓存文件。
尊重锁定节点和当前画布范围。修改后读回核对，说明已完成的操作和仍未完成的事项。
创建图片节点不等于已生成图片；仅在用户明确要求生成时调用生成工具，并遵守宿主当前任务授权和额度通报策略。
`,
  'text-writing': `---
name: text-writing
description: 按目标撰写、整理和编辑文本，保留指定原文，并按需放入画布。
---
# 文本创作
识别用户需要的文体、受众、长度与用途；缺少关键事实时指出，不编造来源。
优先完成用户明确要求的文本工作，只有用户要求落入画布时才创建或修改节点。
涉及已有节点时先读完整原文。标为保留的台词、引文、人物与顺序不得擅自改写。
写作完成后检查逻辑、前后称谓和格式。修改画布后读回核对。
若任务依赖图片、文件或外部服务，使用当前智能体实际拥有的工具；缺少能力就说明，不能把计划描述成已完成的成果。
`,
} as const
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const USER_ID = new RegExp(`^user:(${UUID})$`)
const USER_DIR = new RegExp(`^${UUID}$`)

function directory(parent: string, name: string): string {
  const target = path.join(parent, name)
  if (!fs.existsSync(target)) fs.mkdirSync(target)
  const stat = fs.lstatSync(target)
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('本机画布 Skill 库目录不能是符号链接')
  return target
}

function library(): { root: string; user: string } {
  const settings = path.resolve(getSettingsRoot())
  fs.mkdirSync(settings, { recursive: true })
  const root = directory(settings, 'native-canvas-skills')
  return { root, user: directory(root, 'user') }
}

/** Lazy compatibility for a saved selection; never overwrite an existing customized copy. */
function ensureLegacyBuiltin(key: keyof typeof LEGACY_BUILTINS, root: string): string {
  const folder = directory(directory(root, 'builtin'), key), target = path.join(folder, 'SKILL.md')
  if (!fs.existsSync(target)) fs.writeFileSync(target, LEGACY_BUILTINS[key], { encoding: 'utf8', flag: 'wx', mode: 0o600 })
  const stat = fs.lstatSync(target)
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('SKILL.md 不能是符号链接')
  return folder
}

function summary(id: string, pkg: NativeSkillPackage, source: 'builtin' | 'user'): NativeCanvasSkillSummary {
  return { id, name: pkg.name, description: pkg.description, source, hasScripts: pkg.hasScripts }
}

function writePackageFiles(contentRoot: string, pkg: NativeSkillPackage, compatibility = false): void {
  for (const file of pkg.files) {
    const target = path.resolve(contentRoot, ...file.relativePath.split('/'))
    if (!target.startsWith(`${contentRoot}${path.sep}`)) throw new Error('Skill 文件路径越界')
    fs.mkdirSync(path.dirname(target), { recursive: true })
    const bytes = compatibility && file.relativePath === 'SKILL.md' ? Buffer.from(pkg.compatibilityMarkdown!, 'utf8') : file.bytes
    fs.writeFileSync(target, bytes, { flag: 'wx', mode: file.executable ? 0o700 : 0o600 })
  }
}

/** Missing native metadata is adapted in a separate, content-addressed copy, never in the original package. */
function compatibilityEntry(entry: string, pkg: NativeSkillPackage): string {
  if (!pkg.compatibilityMarkdown) return path.join(entry, 'package', 'SKILL.md')
  const hash = crypto.createHash('sha256').update(pkg.compatibilityMarkdown)
  for (const file of [...pkg.files].sort((a, b) => a.relativePath.localeCompare(b.relativePath))) {
    hash.update(JSON.stringify([file.relativePath, file.bytes.byteLength, !!file.executable])).update(file.bytes)
  }
  const root = directory(entry, 'runtime'), key = hash.digest('hex').slice(0, 24)
  const destination = path.join(root, key)
  if (!fs.existsSync(destination)) {
    const temporaryName = `.pending-${crypto.randomUUID()}`, temporary = path.join(root, temporaryName)
    fs.mkdirSync(temporary)
    try {
      writePackageFiles(temporary, pkg, true)
      renameSyncWithRetry(temporary, destination)
    } catch (error) {
      if (path.dirname(temporary) === root && path.basename(temporary) === temporaryName) fs.rmSync(temporary, { recursive: true, force: true })
      throw error
    }
  }
  const actual = readSkillDirectory(destination), expected = pkg.files
  if (actual.length !== expected.length || actual.some(file => {
    const original = expected.find(item => item.relativePath === file.relativePath)
    const bytes = file.relativePath === 'SKILL.md' ? Buffer.from(pkg.compatibilityMarkdown!, 'utf8') : original?.bytes
    return !bytes || !Buffer.from(file.bytes).equals(bytes)
  })) throw new Error('Skill 兼容入口已被修改，请重新导入；原始包仍保留')
  return path.join(destination, 'SKILL.md')
}

function readUserPackage(entry: string) {
  const label = path.join(entry, 'import-name.txt')
  let fallbackName = path.basename(entry)
  if (fs.existsSync(label)) {
    const stat = fs.lstatSync(label)
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024) throw new Error('已导入的 Skill 名称无效')
    fallbackName = fs.readFileSync(label, 'utf8').trim() || fallbackName
  }
  return describeNativeSkill(readSkillDirectory(path.join(entry, 'package')), fallbackName)
}

// Labels belong to a particular import, outside both the original package and its runtime copy.
const DISPLAY_NAME_FILE = 'display-name.json'

function cleanDisplayName(value: unknown): string {
  if (typeof value !== 'string' || /[\p{Cc}\u2028\u2029]/u.test(value)) throw new Error('Skill 显示名称只能用单行文字')
  const name = value.trim()
  if (name.length > 120) throw new Error('Skill 显示名称不能超过 120 个字符')
  return name
}

function displayNameFile(file: string) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false })
  if (stat && (!stat.isFile() || stat.isSymbolicLink() || stat.nlink > 1)) throw new Error('Skill 显示名称文件无效')
  return stat
}

function readDisplayName(entry: string): string {
  const file = path.join(entry, DISPLAY_NAME_FILE)
  try {
    const stat = displayNameFile(file)
    return stat && stat.size <= 1024 ? cleanDisplayName(readJsonFile(file)) : ''
  } catch {
    // A corrupt label must never hide an otherwise usable Skill.
    return ''
  }
}

export function renameNativeCanvasSkill(id: string, displayName: string): NativeCanvasSkillSummary {
  const name = cleanDisplayName(displayName)
  const { entry, pkg } = readInstalledNativeSkillPackage(id)
  const skill = summary(id, pkg, 'user')
  const file = path.join(entry, DISPLAY_NAME_FILE)
  const current = displayNameFile(file)
  if (!name || name === skill.name) {
    if (current) fs.unlinkSync(file)
    return skill
  }
  writeJsonFileAtomic(file, name)
  return { ...skill, displayName: name }
}

export function listNativeCanvasSkills(): NativeCanvasSkillSummary[] {
  const roots = library(), result: NativeCanvasSkillSummary[] = []
  for (const entry of fs.readdirSync(roots.user)) {
    if (!USER_DIR.test(entry)) continue
    try {
      const folder = path.join(roots.user, entry)
      const stat = fs.lstatSync(folder)
      if (!stat.isDirectory() || stat.isSymbolicLink()) continue
      const skill = summary(`user:${entry}`, readUserPackage(folder), 'user')
      const displayName = readDisplayName(folder)
      if (displayName && displayName !== skill.name) skill.displayName = displayName
      result.push(skill)
    } catch { /* A damaged user import must not hide the rest of the library. Resolve still reports it. */ }
  }
  return result
}

export function importNativeCanvasSkill(sourcePath: string): { skill: NativeCanvasSkillSummary } {
  if (typeof sourcePath !== 'string' || !sourcePath.trim()) throw new Error('请选择 Skill 文件或文件夹')
  return installNativeCanvasSkillPackage(loadNativeSkillPackage(sourcePath))
}

export function installNativeCanvasSkillPackage(pkg: NativeSkillPackage): { skill: NativeCanvasSkillSummary } {
  const roots = library()
  const key = crypto.randomUUID(), staging = path.join(roots.user, `.pending-${key}`), destination = path.join(roots.user, key)
  fs.mkdirSync(staging)
  try {
    const contentRoot = directory(staging, 'package')
    writePackageFiles(contentRoot, pkg)
    if (pkg.compatibilityMarkdown) {
      fs.writeFileSync(path.join(staging, 'import-name.txt'), pkg.name, { flag: 'wx', mode: 0o600 })
      compatibilityEntry(staging, pkg)
    }
    renameSyncWithRetry(staging, destination)
    return { skill: summary(`user:${key}`, pkg, 'user') }
  } catch (error) {
    // Only this freshly created, direct child may be removed; never remove a source Skill.
    if (path.dirname(staging) === roots.user && path.basename(staging) === `.pending-${key}`) fs.rmSync(staging, { recursive: true, force: true })
    throw error
  }
}

/** Read the author's original entry and resources, including packages with a generated native entry. */
export function readInstalledNativeSkillPackage(id: string) {
  const match = typeof id === 'string' && USER_ID.exec(id)
  if (!match) throw new Error('请选择已导入的画布 Skill')
  const entry = path.join(library().user, match[1])
  if (!fs.existsSync(entry) || fs.lstatSync(entry).isSymbolicLink()) throw new Error('选择的 Skill 已不存在或路径无效')
  return { entry, pkg: readUserPackage(entry) }
}

export function resolveNativeCanvasSkills(ids: string[]): Array<{ id: string; name: string; path: string; resourceNames?: string[] }> {
  if (!Array.isArray(ids) || ids.length > 32 || ids.some(id => typeof id !== 'string')) throw new Error('Skill 选择无效或超过 32 个')
  const roots = library()
  return [...new Set(ids)].map(id => {
    if (isBoundWritingSkillId(id)) return resolveBoundWritingSkill(id)
    if (id === bundledDramaSkillId) return { id, name: 'drama-master-table', path: bundledOriginalSkillPath() }
    if (id.startsWith('builtin:') && Object.prototype.hasOwnProperty.call(LEGACY_BUILTINS, id.slice(8))) {
      const folder = ensureLegacyBuiltin(id.slice(8) as keyof typeof LEGACY_BUILTINS, roots.root)
      const pkg = describeNativeSkill(readSkillDirectory(folder), path.basename(folder))
      return { id, name: pkg.name, path: path.join(folder, 'SKILL.md') }
    }
    const { entry, pkg } = readInstalledNativeSkillPackage(id)
    return { id, name: pkg.name, path: compatibilityEntry(entry, pkg), resourceNames: pkg.files.map(file => file.relativePath) }
  })
}

/** Remove an imported copy from discovery. Preserve the source and existing conversation workspaces. */
export function deleteNativeCanvasSkill(id: string): void {
  const match = typeof id === 'string' ? USER_ID.exec(id) : null
  if (!match) throw new Error('只能删除用户导入的 Skill，内置技能不能删除')
  const roots = library()
  const entry = path.resolve(roots.user, match[1])
  if (path.dirname(entry) !== path.resolve(roots.user)) throw new Error('Skill 路径无效')
  if (!fs.existsSync(entry)) return
  const stat = fs.lstatSync(entry)
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Skill 路径无效，不能删除链接目录')
  const deleted = directory(roots.root, '.deleted')
  const target = path.resolve(deleted, `${match[1]}-${crypto.randomUUID()}`)
  if (path.dirname(target) !== path.resolve(deleted)) throw new Error('Skill 删除目标无效')
  fs.renameSync(entry, target)
}
