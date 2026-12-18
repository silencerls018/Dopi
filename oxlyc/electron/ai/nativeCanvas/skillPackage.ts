import fs from 'node:fs'
import path from 'node:path'
import { parse } from 'yaml'
import { readSkillZip } from './skillZip'
import { NATIVE_SKILL_LIMITS, validateSkillRelativePath, validateSkillFileSet, type NativeSkillFile } from './skillFiles'
export { NATIVE_SKILL_LIMITS, type NativeSkillFile } from './skillFiles'
/** Write a validated package into a caller-owned empty staging directory. */
export function writeSkillDirectory(directory: string, files: NativeSkillFile[]): void {
  for (const file of files) {
    const target = path.resolve(directory, ...file.relativePath.split('/'))
    if (!target.startsWith(`${directory}${path.sep}`)) throw new Error('Skill 工作文件路径越界')
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, file.bytes, { flag: 'wx', mode: file.executable ? 0o700 : 0o600 })
  }
}
export type NativeSkillPackage = {
  files: NativeSkillFile[]; name: string; description: string; hasScripts: boolean
  /** A separate native entry point; the imported SKILL.md bytes remain untouched. */
  compatibilityMarkdown?: string
}

/** Accept a package root or one enclosing folder, preserving all relative resources. */
export function skillPackageFromFiles(files: NativeSkillFile[], fallbackName: string): NativeSkillPackage {
  const roots = files.filter(file => /(^|\/)SKILL\.md$/.test(file.relativePath))
  if (roots.length !== 1) throw new Error(roots.length ? '压缩包内有多个 Skill，请分别上传要安装的 Skill 包。' : '压缩包内没有 SKILL.md，无法作为 Skill 安装。')
  const prefix = roots[0].relativePath.slice(0, -'SKILL.md'.length)
  if (files.some(file => !file.relativePath.startsWith(prefix))) throw new Error('Skill 包含根目录之外的文件，请将 SKILL.md 和所需资源放在同一个文件夹内。')
  return describeNativeSkill(files.map(file => ({ ...file, relativePath: file.relativePath.slice(prefix.length) })), fallbackName)
}

function utf8(bytes: Uint8Array): string {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
  catch { throw new Error('SKILL.md 必须使用 UTF-8 编码') }
}

export function describeNativeSkill(files: NativeSkillFile[], fallbackName: string): NativeSkillPackage {
  validateSkillFileSet(files)
  const markdown = files.find(file => file.relativePath === 'SKILL.md')
  if (!markdown || !markdown.bytes.byteLength) throw new Error('Skill 根目录缺少 SKILL.md')
  if (markdown.bytes.byteLength > NATIVE_SKILL_LIMITS.markdownBytes) throw new Error('SKILL.md 超过 1 MB 限制')
  const originalText = utf8(markdown.bytes)
  const text = originalText.replace(/^\uFEFF/, '').trim()
  if (!text) throw new Error('SKILL.md 正文不能为空')
  const header = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text)
  if (/^---\r?\n/.test(text) && !header) throw new Error('SKILL.md 的 YAML 信息缺少结束分隔线')
  let metadata: Record<string, unknown> = {}
  if (header) {
    let parsed: unknown
    try { parsed = parse(header[1], { maxAliasCount: 20 }) }
    catch { throw new Error('SKILL.md 的 YAML 信息格式有误') }
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) metadata = parsed as Record<string, unknown>
  }
  const body = header ? text.slice(header[0].length).trim() : text
  const heading = /^#\s+(.+)$/m.exec(body)?.[1]
  const name = String(typeof metadata.name === 'string' ? metadata.name : heading || fallbackName).trim().slice(0, 120)
  if (!name) throw new Error('Skill 名称不能为空')
  const description = (typeof metadata.description === 'string' ? metadata.description : body.split(/\r?\n/).find(line => line.trim() && !line.startsWith('#')) || '').trim().slice(0, 500)
    || `用户导入的 ${name} Skill。`
  const hasScripts = files.some(file => file.executable || /(^|\/)scripts\//i.test(file.relativePath)
    || /\.(py|[cm]?js|ts|sh|bash|ps1|bat|cmd|exe|com|dll)$/i.test(file.relativePath))
  const nativeMetadata = header && typeof metadata.name === 'string' && !!metadata.name.trim()
    && typeof metadata.description === 'string' && !!metadata.description.trim()
  const compatibilityMarkdown = nativeMetadata ? undefined : [
    '---', `name: ${JSON.stringify(name)}`, `description: ${JSON.stringify(description)}`, '---', '',
    '<!-- Oxlyc 兼容入口：仅补齐原生智能体需要的名称和描述。下面原样保留导入的 SKILL.md；原始包另存于 package 目录，脚本和资源在此目录保留相同相对路径。 -->',
    '', originalText,
  ].join('\n')
  return { files, name, description, hasScripts, ...(compatibilityMarkdown ? { compatibilityMarkdown } : {}) }
}

/** No links, junctions or special files are followed. Bounds are checked before file reads. */
export function readSkillDirectory(directory: string, { forAttachment = false } = {}): NativeSkillFile[] {
  const root = fs.lstatSync(directory)
  if (!root.isDirectory() || root.isSymbolicLink()) throw new Error('Skill 目录不能是符号链接')
  const files: NativeSkillFile[] = []
  let total = 0, entries = 0
  const walk = (current: string, prefix: string): void => {
    for (const entry of fs.readdirSync(current)) {
      if (++entries > NATIVE_SKILL_LIMITS.files) throw new Error('Skill 文件数量超过限制（512 个）')
      // A chat attachment may leave the machine. Omit local configuration,
      // VCS metadata, dependency trees and OS thumbnails from the archive.
      if (forAttachment && (entry.startsWith('.') || /^(node_modules|__MACOSX|__pycache__|Thumbs\.db|desktop\.ini)$/i.test(entry))) continue
      const relativePath = validateSkillRelativePath(prefix ? `${prefix}/${entry}` : entry)
      const absolute = path.join(current, entry)
      const stat = fs.lstatSync(absolute)
      if (stat.isSymbolicLink()) throw new Error('Skill 不能包含符号链接或目录联接')
      if (stat.isDirectory()) { walk(absolute, relativePath); continue }
      if (!stat.isFile()) throw new Error('Skill 不能包含特殊文件')
      if (forAttachment && stat.nlink > 1) throw new Error('Skill 附件不能包含硬链接，请改用独立文件。')
      total += stat.size
      if (stat.size > NATIVE_SKILL_LIMITS.fileBytes || total > NATIVE_SKILL_LIMITS.totalBytes) throw new Error('Skill 文件体积超过限制')
      const bytes = fs.readFileSync(absolute)
      if (bytes.byteLength !== stat.size) throw new Error('Skill 文件在导入过程中发生变化，请重试')
      files.push({ relativePath, bytes, executable: Boolean(stat.mode & 0o111) })
    }
  }
  walk(directory, '')
  validateSkillFileSet(files)
  return files
}

export function readLegacyPackage(bytes: Uint8Array): NativeSkillFile[] {
  let value: unknown
  try { value = JSON.parse(utf8(bytes)) }
  catch { throw new Error('Skill JSON 包格式有误') }
  const pkg = value as { version?: unknown; files?: unknown } | null
  if (!pkg || pkg.version !== 'oxlyc-skill-v1' || !pkg.files || typeof pkg.files !== 'object' || Array.isArray(pkg.files)) throw new Error('只支持 oxlyc-skill-v1 格式的 JSON Skill 包')
  return Object.entries(pkg.files).map(([relativePath, text]) => {
    if (typeof text !== 'string' || /[\\/]/.test(relativePath) || !/\.(md|json|txt)$/i.test(relativePath)) throw new Error('JSON Skill 包只能包含顶层文本文件')
    return { relativePath, bytes: Buffer.from(text, 'utf8') }
  })
}

export function loadNativeSkillPackage(sourcePath: string, { allowArchiveSidecars = false, allowNamedMarkdown = false } = {}): NativeSkillPackage {
  const absolute = path.resolve(sourcePath)
  const stat = fs.lstatSync(absolute)
  if (stat.isSymbolicLink()) throw new Error('不能从符号链接导入 Skill')
  if (stat.isDirectory()) return describeNativeSkill(readSkillDirectory(absolute), path.basename(absolute))
  if (!stat.isFile()) throw new Error('请选择 SKILL.md、Skill 文件夹、ZIP、.skill 或 JSON 包')
  if (stat.size > NATIVE_SKILL_LIMITS.archiveBytes) throw new Error('Skill 导入文件超过 32 MB 限制')
  const bytes = fs.readFileSync(absolute)
  if (bytes.byteLength !== stat.size) throw new Error('Skill 文件正在替换，请稍后重试。')
  const extension = path.extname(absolute).toLowerCase()
  let files: NativeSkillFile[]
  if (extension === '.skill' && /^(?:---\r?\n|#\s)/u.test(bytes.subarray(0, 16).toString('utf8').replace(/^\uFEFF/u, ''))) {
    files = [{ relativePath: 'SKILL.md', bytes }]
  } else if (extension === '.zip' || extension === '.skill') files = readSkillZip(bytes, allowArchiveSidecars || extension === '.skill')
  else if (extension === '.json') files = readLegacyPackage(bytes)
  else if (path.basename(absolute).toLowerCase() === 'skill.md' || (extension === '.md' && allowNamedMarkdown && /^(?:---\r?\n|#\s)/u.test(utf8(bytes).trimStart()))) files = [{ relativePath: 'SKILL.md', bytes }]
  else throw new Error('请选择 SKILL.md、Skill 文件夹、ZIP、.skill 或 JSON 包')
  return describeNativeSkill(files, path.basename(absolute, extension))
}
