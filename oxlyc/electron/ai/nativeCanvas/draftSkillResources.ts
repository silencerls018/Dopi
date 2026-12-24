import { resizeAttachmentImage } from '../../capabilityCore/canvasAttachmentMedia'
import { sniffMediaContentType } from '../../assets/sniffMediaContentType'
import { isBoundWritingSkillId } from '../../shared/boundWritingSkillId'
import { readBoundWritingSkillPackage } from './boundWritingSkills'
import { doubaoSkillResourceTool, NonTextSkillResource, readDoubaoSkillResource } from './doubaoSkillResources'
import type { CanvasMcpResult, CanvasMcpTool } from './mcpClient'
import type { ResolvedNativeCanvasSkill } from './skillWorkspace'

export const draftSkillTool = 'oxlyc_read_draft_skill'
export const draftResourceGuide = '已有资料足够时直接交付。需要补充参考时用 ' + draftSkillTool +
  ' 按包内相对路径读取，分段内容按 nextOffset 续读。仅在需要核对文件名且索引不足时用 path="." 查目录。不执行本机命令或脚本，不修改文件。可选参考不可用时用已有资料继续，缺少必需资料时说明缺失项。'

export function draftResourceTool(skills: ResolvedNativeCanvasSkill[], textOnly: boolean): CanvasMcpTool {
  const base = doubaoSkillResourceTool.inputSchema
  // Exact declarations (including key order) identify resumable breakdown sessions.
  const tool = { ...doubaoSkillResourceTool, name: draftSkillTool }
  if (skills.length > 1) return { ...tool,
    description: '按 skillId 读取本次总表或写词 Skill 的 SKILL.md、相对路径引用文件或目录。path="." 列出包内文件。',
    inputSchema: { ...base, required: ['skillId', 'path'], properties: {
      ...(base.properties as Record<string, unknown>), skillId: { type: 'string', enum: skills.map(skill => skill.id) },
    } },
  }
  return !textOnly && skills.some(s => isBoundWritingSkillId(s.id))
    ? { ...tool, description: '只读所选包。path="." 列出文件，用相对路径读取 SKILL.md、引用的 UTF-8 文本或参考图。' }
    : tool
}

/** Small packages get a filename index, never the contents of unrequested references. */
export function draftResourceIndex(names?: string[]) {
  if (!names?.length) return ''
  const paths = JSON.stringify(names)
  return paths.length <= 1600 ? '所选写词包内文件名（仅作索引）' + paths : '写词包内共有 ' + names.length + ' 个文件，需要时用 path="." 查询。'
}

export async function readDraftResource(skill: ResolvedNativeCanvasSkill, args: Record<string, unknown>,
  textOnly: boolean, signal: AbortSignal): Promise<CanvasMcpResult> {
  signal.throwIfAborted()
  try {
    return readDoubaoSkillResource([skill], args)
  } catch (error) {
    if (error instanceof Error && 'code' in error) throw new Error('未能读取所选包内的文件。请用 path="." 核对相对路径。', { cause: error })
    if (!isBoundWritingSkillId(skill.id) || typeof args.path !== 'string' || !(error instanceof NonTextSkillResource)) throw error
    const file = readBoundWritingSkillPackage(skill.id).files.find(file => file.relativePath === args.path)
    if (!file || !sniffMediaContentType(file.bytes.subarray(0, 1024))?.startsWith('image/')) throw error
    if (textOnly) throw new Error('当前助手仅支持文字，此 Skill 文件需要能读图的模型。', { cause: error })
    const image = await resizeAttachmentImage(Buffer.from(file.bytes))
    signal.throwIfAborted()
    return { content: [{ type: 'image', data: image.bytes.toString('base64'), mimeType: 'image/jpeg' }] }
  }
}
