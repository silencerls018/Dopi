import { app } from 'electron'
import fs from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import { CANVAS_CREATIVE_SKILLS, CANVAS_SKILL_PAGE_CHARS, isCanvasCreativeSkillName } from '../shared/canvasCreativeSkills'
import { bundledDramaSkillId } from '../shared/dramaSkill'
import { assertCanvasAssistantTurn, assertSelectedCanvasSkill, recordCanvasSkillEntryRead, recordCanvasSkillPageVersion } from './canvasAssistantScope'
import { isBoundWritingSkillId } from '../shared/boundWritingSkillId'
import { CanvasResourceRejected } from '../shared/canvasOperationRejected'
import { readBoundWritingSkillPackage } from '../ai/nativeCanvas/boundWritingSkills'
import { resolveNativeCanvasSkills } from '../ai/nativeCanvas/skills'
import { readSkillDirectory } from '../ai/nativeCanvas/skillPackage'

export type CanvasCreativeSkillContent = { name: string; title: string; content: string; version: string; files?: string[]; resource?: string; offset?: number; complete?: boolean; nextOffset?: number }
const MAX_SKILL_BYTES = 64 * 1024

/** Builtin resources or the exact user Skill selected for this leased turn. */
export async function loadCanvasCreativeSkill(params: Record<string, unknown>): Promise<CanvasCreativeSkillContent> {
  assertCanvasAssistantTurn(params)
  if (typeof params.name === 'string' && (params.name.startsWith('user:') || params.name === bundledDramaSkillId || isBoundWritingSkillId(params.name))) {
    assertSelectedCanvasSkill(params)
    const pinned = isBoundWritingSkillId(params.name)
    const skill = pinned ? readBoundWritingSkillPackage(params.name) : resolveNativeCanvasSkills([params.name])[0]
    const files = 'files' in skill ? skill.files : readSkillDirectory(path.dirname(skill.path))
    const resource = typeof params.resource === 'string' ? params.resource : 'SKILL.md'
    const file = files.find(row => row.relativePath === resource)
    if (!file) throw new CanvasResourceRejected('Skill 中不存在这个资源，请使用返回的文件列表。', 'skill_resource_unavailable', params.name)
    if (!pinned && file.bytes.byteLength > 1024 * 1024) throw new Error('此 Skill 资源超过 1 MB 文本读取上限。')
    let content: string
    try { content = new TextDecoder('utf-8', { fatal: true }).decode(file.bytes) } catch { throw new Error('此 Skill 资源不是 UTF-8 文本，当前画布工具无法读取。') }
    if (content.includes('\0')) throw new Error('此 Skill 资源不是 UTF-8 文本，当前画布工具无法读取。')
    const start = params.offset ?? 0
    if (typeof start !== 'number' || !Number.isSafeInteger(start) || start < 0 || start > content.length
      || /[\uDC00-\uDFFF]/u.test(content.charAt(start))) throw new Error('Skill 文本偏移无效，请使用返回的 nextOffset。')
    let end = Math.min(content.length, start + CANVAS_SKILL_PAGE_CHARS)
    if (end < content.length && /[\uD800-\uDBFF]/u.test(content.charAt(end - 1))) end--
    const version = crypto.createHash('sha256').update(file.bytes).digest('hex')
    recordCanvasSkillPageVersion(params, resource, start, version)
    if (pinned && resource === 'SKILL.md') recordCanvasSkillEntryRead(params, start, end, content.length)
    return { name: params.name, title: skill.name, content: content.slice(start, end), resource, offset: start, complete: end === content.length,
      ...(!start && (!pinned || resource === 'SKILL.md') && { files: files.map(row => row.relativePath) }),
      ...(end < content.length && { nextOffset: end }), version }
  }
  if (params.resource !== undefined) throw new Error('内置技能不接受资源路径')
  if (!isCanvasCreativeSkillName(params.name)) throw new Error('未知画布专业技能，请使用工具列出的技能名称')
  const skill = CANVAS_CREATIVE_SKILLS.find(entry => entry.name === params.name)!
  // Electron fs resolves this same relative resource path in development and inside app.asar.
  const resources = path.join(app.getAppPath(), 'resources')
  const root = path.join(resources, 'canvas-creative-skills')
  const directory = path.join(root, skill.name)
  const target = path.join(directory, 'SKILL.md')
  for (const folder of [resources, root, directory]) {
    const stat = await fs.lstat(folder)
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('画布专业技能必须来自应用内置资源目录')
  }
  const stat = await fs.lstat(target)
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_SKILL_BYTES) throw new Error('内置画布专业技能文件无效')
  const bytes = await fs.readFile(target)
  assertCanvasAssistantTurn(params)
  if (bytes.byteLength > MAX_SKILL_BYTES || !bytes.toString('utf8').trim()) throw new Error('内置画布专业技能正文无效')
  return { name: skill.name, title: skill.title, content: bytes.toString('utf8'), version: crypto.createHash('sha256').update(bytes).digest('hex') }
}
