import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { writeJsonFileAtomic } from '../../jsonFile'
import { describeNativeSkill, readSkillDirectory, writeSkillDirectory, type NativeSkillFile } from './skillPackage'
import { describeBoundWritingSkill, isBoundWritingSkillId, readBoundWritingSkillPackage } from './boundWritingSkills'

export type ResolvedNativeCanvasSkill = { id: string; name: string; path: string }
export type PreparedNativeCanvasSkill = ResolvedNativeCanvasSkill & { content: string }

/** Scoped breakdowns read the authoritative package with oxlyc_read_draft_skill. */
export function nativePromptSkills(input: { execution?: unknown; scope?: string; skills: ResolvedNativeCanvasSkill[] }) {
  return input.execution && input.scope === 'drama' ? [] : input.skills
}
const MANAGED_NAME = /^oxlyc-native-[0-9a-f]{24}$/
const MANIFEST = 'oxlyc-native-skills.json'

function plainDirectory(parent: string, name: string): string {
  const target = path.join(parent, name)
  if (!fs.existsSync(target)) fs.mkdirSync(target)
  const stat = fs.lstatSync(target)
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Skill 工作目录不能包含链接或普通文件')
  return target
}

function ownedNames(manifest: string): string[] {
  if (!fs.existsSync(manifest)) return []
  const stat = fs.lstatSync(manifest)
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 16_384) throw new Error('Skill 工作区清单无效')
  let value: { version?: unknown; entries?: unknown }
  try { value = JSON.parse(fs.readFileSync(manifest, 'utf8')) }
  catch { throw new Error('Skill 工作区清单损坏，原有文件已保留') }
  if (!value || value.version !== 1 || !Array.isArray(value.entries) || value.entries.length > 64
    || value.entries.some(name => typeof name !== 'string' || (!MANAGED_NAME.test(name) && !isBoundWritingSkillId(name)))) throw new Error('Skill 工作区清单无效')
  return [...new Set(value.entries as string[])]
}

function workspaceFolder(id: string, name: string) {
  // The Agent Skills format uses the declared package name as the directory name.
  if (isBoundWritingSkillId(id) && name.length <= 64 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)
    && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(name) && !MANAGED_NAME.test(name)) return name
  return `oxlyc-native-${crypto.createHash('sha256').update(id).digest('hex').slice(0, 24)}`
}

function sameFiles(directory: string, files: NativeSkillFile[]): boolean {
  try {
    const actual = readSkillDirectory(directory)
    return actual.length === files.length && actual.every(file => {
      const expected = files.find(value => value.relativePath === file.relativePath)
      return expected && Buffer.from(file.bytes).equals(expected.bytes)
        && (process.platform === 'win32' || !!file.executable === !!expected.executable)
    })
  } catch { return false }
}

/** Copy only host-resolved selections into the agent's discoverable workspace.
 * Original imports are never written. Deselected or modified working copies are
 * archived outside .agents/skills, preserving any script output for the user.
 * Call before starting/resuming the native process, including with [] to clear selection.
 */
export function prepareNativeCanvasSkills(skills: ResolvedNativeCanvasSkill[], workspace: string): PreparedNativeCanvasSkill[] {
  if (!Array.isArray(skills) || skills.length > 32) throw new Error('Skill 选择无效或超过 32 个')
  if (!path.isAbsolute(workspace) || fs.lstatSync(workspace).isSymbolicLink() || !fs.statSync(workspace).isDirectory()) throw new Error('Skill 需要有效的会话工作目录')
  const root = fs.realpathSync(workspace)
  const selected = [...new Map(skills.map(skill => {
    if (!skill || typeof skill.id !== 'string' || !skill.id || skill.id.length > 200
      || typeof skill.path !== 'string' || !path.isAbsolute(skill.path) || path.basename(skill.path) !== 'SKILL.md') throw new Error('选中的 Skill 路径无效')
    return [skill.id, skill] as const
  })).values()].map(skill => {
    const pkg = isBoundWritingSkillId(skill.id) ? readBoundWritingSkillPackage(skill.id)
      : describeNativeSkill(readSkillDirectory(path.dirname(skill.path)), skill.name)
    const compatibilityEntry = isBoundWritingSkillId(skill.id) ? undefined : pkg.compatibilityMarkdown
    const content = compatibilityEntry || Buffer.from(pkg.files.find(file => file.relativePath === 'SKILL.md')!.bytes).toString('utf8')
    const files = compatibilityEntry ? pkg.files.map(file => file.relativePath === 'SKILL.md' ? { ...file, bytes: Buffer.from(content) } : file) : pkg.files
    return { ...skill, name: pkg.name, content, files, directory: workspaceFolder(skill.id, pkg.name) }
  })
  if (!selected.length && !fs.existsSync(path.join(root, '.agents', MANIFEST))) return []
  const agents = plainDirectory(root, '.agents'), catalog = plainDirectory(agents, 'skills')
  const manifest = path.join(agents, MANIFEST), previousEntries = ownedNames(manifest)
  const previous = [...new Set(previousEntries.map(entry => isBoundWritingSkillId(entry)
    ? selected.find(skill => skill.id === entry)?.directory ?? workspaceFolder(entry, describeBoundWritingSkill(entry).name)
    : entry))]
  const nextNames = selected.map(skill => skill.directory)
  if (new Set(nextNames).size !== nextNames.length) throw new Error('本次所选 Skill 的目录名称重复，请分别使用')
  const nextEntries = selected.map(skill => isBoundWritingSkillId(skill.id) ? skill.id : skill.directory)
  const allEntries = [...new Set([...previousEntries, ...nextEntries])]
  const allNames = [...new Set([...previous, ...nextNames])]
  if (allEntries.length > 64) throw new Error('Skill 工作区有未完成的更新，请新建对话；原有文件已保留')
  for (const name of allNames) {
    const target = path.join(catalog, name)
    if (!fs.existsSync(target)) continue
    const stat = fs.lstatSync(target)
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('受管 Skill 路径不能是链接或普通文件')
    if (!previous.includes(name)) throw new Error('Skill 工作区存在同名用户目录，已保留，请新建对话后重试')
  }
  const replacements = selected.filter(skill => !sameFiles(path.join(catalog, skill.directory), skill.files))
  const stages = new Map<string, string>()
  try {
    for (const skill of replacements) {
      // Staging stays outside the discovery directory, so incomplete packages cannot load.
      const stage = path.join(agents, `.oxlyc-skill-pending-${crypto.randomUUID()}`)
      fs.mkdirSync(stage); stages.set(skill.directory, stage); writeSkillDirectory(stage, skill.files)
    }
    // Record ownership before publishing; a failed rename is recoverable next turn.
    writeJsonFileAtomic(manifest, { version: 1, entries: allEntries })
    const retire = previous.filter(name => !nextNames.includes(name) || stages.has(name))
    if (retire.some(name => fs.existsSync(path.join(catalog, name)))) {
      const archive = plainDirectory(root, '.oxlyc-skill-archive')
      for (const name of retire) {
        const source = path.join(catalog, name)
        if (fs.existsSync(source)) fs.renameSync(source, path.join(archive, `${name}-${crypto.randomUUID()}`))
      }
    }
    for (const [name, stage] of stages) fs.renameSync(stage, path.join(catalog, name))
    writeJsonFileAtomic(manifest, { version: 1, entries: nextEntries })
  } finally {
    for (const stage of stages.values()) {
      if (path.dirname(stage) === agents && path.basename(stage).startsWith('.oxlyc-skill-pending-')) fs.rmSync(stage, { recursive: true, force: true })
    }
  }
  return selected.map(skill => ({ id: skill.id, name: skill.name, path: path.join(catalog, skill.directory, 'SKILL.md'), content: skill.content }))
}
