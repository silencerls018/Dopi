import { resizeAttachmentImage } from '../../capabilityCore/canvasAttachmentMedia'
import { sniffMediaContentType } from '../../assets/sniffMediaContentType'
import { isBoundWritingSkillId } from '../../shared/boundWritingSkillId'
import { readBoundWritingSkillPackage } from './boundWritingSkills'
import { readDramaReferenceImage } from '../../dramaAssets/draftReference'
import { CANVAS_CHAT_ATTACHMENT_TOOL } from '../../shared/canvasAttachments'
import { doubaoSkillResourceTool, readDoubaoSkillResource } from './doubaoSkillResources'
import type { NativeCanvasTurnInput } from './runtime'

export function createDraftExecution(
  input: Pick<NativeCanvasTurnInput, 'projectRoot' | 'projectId' | 'skills' | 'attachments' | 'agent' | 'signal'>,
  onSkillRead?: (skillId: string) => void,
): NonNullable<NativeCanvasTurnInput['execution']> & { assertWritingEntryRead(): void } {
  const packaged = input.skills.length === 2
  const writingOnly = input.skills.length === 1 && isBoundWritingSkillId(input.skills[0].id)
  let readOffset = 0, entryComplete = false
  const reported = new Set<string>()
  const skillTool = { ...doubaoSkillResourceTool, name: 'oxlyc_read_draft_skill',
    ...(packaged && { description: '按 skillId 读取本次总表或写词 Skill 的 SKILL.md、相对路径引用文件或目录。path="." 列出包内文件。',
      inputSchema: { ...doubaoSkillResourceTool.inputSchema, required: ['skillId', 'path'],
        properties: { ...(doubaoSkillResourceTool.inputSchema.properties as Record<string, unknown>),
          skillId: { type: 'string', enum: input.skills.map(skill => skill.id) } } } }) }
  const attachments = input.attachments || []
  const textOnly = input.agent === 'doubao' || input.agent === 'doubaocli'
  if (attachments.length && textOnly) throw new Error('豆包画布助手只支持文字。本次写词 Skill 带有参考图，请选择能读图的模型。')
  const imageTool = { name: CANVAS_CHAT_ATTACHMENT_TOOL, description: '按 attachmentId 读取本次写词 Skill 随附的参考图。',
    inputSchema: { type: 'object', properties: { attachmentId: { type: 'string' } }, required: ['attachmentId'], additionalProperties: false } }
  const tools = attachments.length ? [skillTool, imageTool] : [skillTool]
  return {
    instructions: writingOnly ? `本次写词使用 ${input.skills[0].name}。先调用 oxlyc_read_draft_skill，path 为 SKILL.md。按入口引用继续读取包内相对路径。分段文件按 nextOffset 继续读到 complete。按照此 Skill 和用户要求交付写词结果。`
      : ['按本条请求交付。需要补充资料时可返回本条约定的资料请求 JSON，或用 oxlyc_read_draft_skill 读取所附 Skill 及参考。场次拆分交付本段工作稿 JSON，单场补漏交付 candidates，单项写词交付成品提示词。校核、渲染和入库由应用执行。',
      ...(packaged ? ['需要查看所选包时，通过 skillId、path 读取 SKILL.md 或其引用的文件。',
        JSON.stringify(input.skills.map(({ id, name }) => ({ skillId: id, name })))] : [])].join('\n'),
    beginTurn: () => () => {},
    assertWritingEntryRead() {
      if (writingOnly && !entryComplete) throw new Error('所选智能体尚未完整读取写词 Skill 的 SKILL.md，请重试或选择其他智能体。')
    },
    mcpClient: {
      listTools: async () => { input.signal.throwIfAborted(); return tools },
      callTool: async (name, args) => {
        input.signal.throwIfAborted()
        if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('拆解工具参数无效')
        const values = args as Record<string, unknown>
        if (name === skillTool.name) {
          const selected = values.skillId === undefined && !packaged ? input.skills[0] : input.skills.find(skill => skill.id === values.skillId)
          if (!selected) throw new Error('请选择本次拆解附带的 Skill。')
          try {
            const result = readDoubaoSkillResource([selected], values)
            if (onSkillRead && !reported.has(selected.id) && typeof JSON.parse(result.content![0].text!).content === 'string') {
              reported.add(selected.id)
              onSkillRead(selected.id)
            }
            if (writingOnly && values.path === 'SKILL.md') {
              const page = JSON.parse(result.content![0].text!) as { offset: number; content: string; totalCharacters: number }
              if (page.offset <= readOffset) readOffset = Math.max(readOffset, page.offset + page.content.length)
              entryComplete = readOffset >= page.totalCharacters
            }
            return result
          }
          catch (error) {
            if (!isBoundWritingSkillId(selected.id) || typeof values.path !== 'string') throw error
            const file = readBoundWritingSkillPackage(selected.id).files.find(file => file.relativePath === values.path)
            if (!file || !sniffMediaContentType(file.bytes.subarray(0, 1024))?.startsWith('image/')) throw error
            if (textOnly) throw new Error('豆包画布助手仅支持文字，此 Skill 文件需要能读图的模型。', { cause: error })
            const image = await resizeAttachmentImage(Buffer.from(file.bytes))
            input.signal.throwIfAborted()
            return { content: [{ type: 'image', data: image.bytes.toString('base64'), mimeType: 'image/jpeg' }] }
          }
        }
        if (name !== imageTool.name) throw new Error('拆解会话仅能读取本轮 Skill 和参考图。')
        const ref = attachments.find(row => row.id === values.attachmentId)
        if (!ref) throw new Error('当前拆解没有此参考图。')
        const bytes = await readDramaReferenceImage(input.projectRoot, input.projectId, ref, input.signal)
        const image = await resizeAttachmentImage(bytes)
        input.signal.throwIfAborted()
        return { content: [{ type: 'image', data: image.bytes.toString('base64'), mimeType: 'image/jpeg' }] }
      },
    },
  }
}
