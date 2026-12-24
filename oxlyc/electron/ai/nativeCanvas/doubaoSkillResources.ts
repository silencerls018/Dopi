import fs from 'node:fs'
import path from 'node:path'
import { TextDecoder } from 'node:util'
import type { PreparedNativeCanvasSkill } from './skillWorkspace'
import type { CanvasMcpResult, CanvasMcpTool } from './mcpClient'

export const doubaoSkillResourceTool: CanvasMcpTool = { name: 'oxlyc_read_skill_resource',
  description: '只读本条消息选中 Skill 包内的 UTF-8 文本。path="." 列出参考文件；其他 path 为包内相对路径，可分页读取。不能执行脚本或访问包外文件。',
  inputSchema: { type: 'object', properties: { path: { type: 'string' }, offset: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 32768 } }, required: ['path'], additionalProperties: false } }
const MAX_FILE_BYTES = 2 * 1024 * 1024
export class NonTextSkillResource extends Error {}
const textResult = (value: unknown): CanvasMcpResult => ({ content: [{ type: 'text', text: JSON.stringify(value) }] })

export function readDoubaoSkillResource(skills: ReadonlyArray<Pick<PreparedNativeCanvasSkill, 'path'>>, args: Record<string, unknown>): CanvasMcpResult {
  if (skills.length !== 1) throw new Error('本条消息没有唯一选中的 Skill')
  const requested = args.path
  if (typeof requested !== 'string' || !requested || requested.length > 512 || /[\\:\0]/.test(requested)
    || requested.startsWith('/') || requested.split('/').some(part => part === '..' || !part)) throw new Error('Skill 资源必须是包内相对路径')
  const root = path.dirname(skills[0].path)
  if (fs.lstatSync(root).isSymbolicLink() || !fs.statSync(root).isDirectory() || fs.realpathSync(root) !== root) throw new Error('Skill 资源目录不能包含链接')
  const plain = (relative: string) => {
    const parts = relative.split('/').filter(value => value !== '.')
    let file = root
    for (const part of parts) {
      file = path.join(file, part)
      if (fs.lstatSync(file).isSymbolicLink()) throw new Error('Skill 资源不能包含链接')
    }
    if (file !== root && !file.startsWith(root + path.sep)) throw new Error('Skill 资源路径越界')
    return file
  }
  const file = plain(requested), stat = fs.lstatSync(file)
  if (stat.isDirectory()) {
    const entries: Array<{ path: string; bytes: number }> = []
    const walk = (directory: string, prefix: string) => {
      for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        if (entries.length >= 1000) throw new Error('Skill 包文件数量超过只读工具限制')
        const relative = prefix + entry.name
        const target = plain(relative), info = fs.lstatSync(target)
        if (info.isDirectory()) walk(target, relative + '/')
        else if (info.isFile()) entries.push({ path: relative, bytes: info.size })
        else throw new Error('Skill 包包含不支持的文件类型')
      }
    }
    walk(file, requested === '.' ? '' : requested + '/')
    return textResult({ files: entries, scriptsExecutable: false })
  }
  if (!stat.isFile() || stat.size > MAX_FILE_BYTES) throw new NonTextSkillResource('Skill 资源只支持 2 MiB 以内的文本文件')
  const offset = args.offset ?? 0, limit = args.limit ?? 16_384
  if (!Number.isSafeInteger(offset) || Number(offset) < 0 || !Number.isSafeInteger(limit) || Number(limit) < 1 || Number(limit) > 32768) throw new Error('Skill 资源分页参数无效')
  // Open without following a final symlink; validate the handle again before reading.
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0))
  try {
    const info = fs.fstatSync(fd)
    if (!info.isFile() || info.size > MAX_FILE_BYTES) throw new Error('Skill 资源文件在读取前发生变化')
    let content: string
    try { content = new TextDecoder('utf-8', { fatal: true }).decode(fs.readFileSync(fd)) }
    catch { throw new NonTextSkillResource('该 Skill 资源不是 UTF-8 文本。请选择文本参考文件。') }
    if (content.includes('\0')) throw new NonTextSkillResource('该 Skill 资源不能作为文本读取。')
    const end = Math.min(content.length, Number(offset) + Number(limit))
    return textResult({ path: requested, content: content.slice(Number(offset), end), totalCharacters: content.length,
      offset, complete: end >= content.length, ...(end < content.length ? { nextOffset: end } : {}), scriptsExecutable: false })
  } finally { fs.closeSync(fd) }
}
