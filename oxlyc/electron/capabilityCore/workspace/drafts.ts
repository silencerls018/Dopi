import { zipSync } from 'fflate'
import { validateSkillRelativePath, validateSkillFileSet, type NativeSkillFile } from '../../ai/nativeCanvas/skillFiles'
import { skillPackageFromFiles } from '../../ai/nativeCanvas/skillPackage'
import { readBoundedZip } from '../../ai/nativeCanvas/skillZip'

const MAX_BYTES = 8 * 1024 * 1024
const MAX_CODE_INPUT = 2 * 1024 * 1024

function validateName(path: string) {
  if (path.endsWith('/') || /[\p{Bidi_Control}\p{Cs}]/u.test(path) ||
      path.split('/').some(part => ['__proto__','constructor','prototype'].includes(part.toLowerCase())))
    throw new Error('请使用普通的相对文件名。')
  return validateSkillRelativePath(path)
}

export function textFile(path: string, content: string): NativeSkillFile {
  if (/\p{Cs}/u.test(content) || content.includes('\0')) throw new Error('工作区写入需要有效文本。')
  return { relativePath: validateName(path), bytes: Buffer.from(content) }
}

function decode(file: NativeSkillFile) {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(file.bytes)
    if (!text.includes('\0')) return text
  } catch { /* keep original bytes for bundling */ }
  return undefined
}

export class WorkspaceDrafts {
  private files = new Map<string, NativeSkillFile>()
  private bytes = 0
  // Validate the entire candidate batch before changing any of the files.
  merge(batch: NativeSkillFile[], replace: boolean) {
    validateSkillFileSet(batch)
    const next = new Map(this.files)
    for (const file of batch) {
      const key = validateName(file.relativePath)
      if (!replace && next.has(key)) throw new Error('已有同名草稿，未覆盖。请先核对文件列表。')
      next.set(key, file)
    }
    const files = [...next.values()]
    validateSkillFileSet(files)
    const size = files.reduce((n, item) => n + item.bytes.byteLength, 0)
    if (size > MAX_BYTES || files.length > 256) throw new Error('本轮工作区上限为 8 MB、256 个文件，请分批处理。')
    this.files = next
    this.bytes = size
  }

  relocate(path?: string, destination?: string) {
    if (!path || !this.files.has(path)) throw new Error('请用 list 确认要修改的草稿。')
    const source = this.files.get(path)!
    const next = new Map(this.files)
    next.delete(path)
    if (destination) {
      const key = validateName(destination)
      if (next.has(key)) throw new Error('已有同名草稿，未覆盖。')
      next.set(key, { ...source, relativePath: key })
      validateSkillFileSet([...next.values()])
    } else this.bytes -= source.bytes.byteLength
    this.files = next
    return this.list()
  }

  list() {
    return { bytes: this.bytes, files: Array.from(this.files, ([path, file]) => ({ path, bytes: file.bytes.byteLength })) }
  }

  read(path?: string) {
    const file = path ? this.files.get(path) : this.files.size === 1 ? [...this.files.values()][0] : undefined
    if (!file) throw new Error('请用 list 确认工作区文件的相对路径。')
    const text = decode(file)
    if (text === undefined) throw new Error('此文件不是 UTF-8 文本，可原样打包。')
    return text
  }

  inputs() {
    const files: Record<string,string> = Object.create(null)
    let total = 0
    for (const [path, file] of this.files) {
      const value = decode(file)
      if (value === undefined) continue
      total += file.bytes.byteLength
      if (total > MAX_CODE_INPUT) throw new Error('计算输入超过 2 MB，请分批处理。')
      files[path] = value
    }
    return files
  }

  archive(skill = false) {
    if (!this.files.size) throw new Error('工作区还是空的，请先写入文件。')
    const entries = [...this.files.values()]
    const entry = entries.find(file => /(?:^|\/)SKILL\.md$/u.test(file.relativePath))
    const zipped = Buffer.from(zipSync(Object.fromEntries(entries.map(f => [f.relativePath, f.bytes])), { level: 0, mtime: new Date(2000, 0, 1) }))
    const restored = readBoundedZip(zipped)
    if (restored.length !== entries.length || restored.some(f => !Buffer.from(f.bytes).equals(this.files.get(f.relativePath)!.bytes)))
      throw new Error('压缩包内容校验失败，未保存。')
    if (skill || entry) {
      const pkg = skillPackageFromFiles(restored, 'skill')
      const body = this.read(entry?.relativePath)
      if (pkg.compatibilityMarkdown || !body.trim().replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/u, '').trim())
        throw new Error('请在 SKILL.md 开头提供 YAML 的 name、description，并写明实际使用步骤。')
      return { zipped, skillName: pkg.name }
    }
    return { zipped }
  }
}
