import { resizeAttachmentImage } from '../../capabilityCore/canvasAttachmentMedia'
import { isBoundWritingSkillId } from '../../shared/boundWritingSkillId'
import { readDramaReferenceImage } from '../../dramaAssets/draftReference'
import { CANVAS_CHAT_ATTACHMENT_TOOL } from '../../shared/canvasAttachments'
import { draftResourceGuide, draftResourceTool, readDraftResource } from './draftSkillResources'
import { withWritingCharacterCount, writingCountGuide } from './workbuddyWritingTools'
import type { CanvasMcpClient } from './mcpClient'
import type { NativeCanvasTurnInput } from './runtime'

export function createDraftExecution(
  input: Pick<NativeCanvasTurnInput, 'projectRoot' | 'projectId' | 'skills' | 'attachments' | 'agent' | 'signal'>,
  onSkillRead?: (skillId: string) => void,
): NonNullable<NativeCanvasTurnInput['execution']> & { assertWritingEntryRead(): void } {
  const packaged = input.skills.length === 2
  const writingOnly = input.skills.length === 1 && isBoundWritingSkillId(input.skills[0].id)
  let readOffset = 0, entryComplete = false
  const reported = new Set<string>()
  const attachments = input.attachments || []
  const textOnly = input.agent === 'doubao' || input.agent === 'doubaocli'
  const skillTool = draftResourceTool(input.skills, textOnly)
  if (attachments.length && textOnly) throw new Error('豆包画布助手只支持文字。本次写词 Skill 带有参考图，请选择能读图的模型。')
  const imageTool = { name: CANVAS_CHAT_ATTACHMENT_TOOL, description: '按 attachmentId 读取本次写词 Skill 随附的参考图。',
    inputSchema: { type: 'object', properties: { attachmentId: { type: 'string' } }, required: ['attachmentId'], additionalProperties: false } }
  const tools = attachments.length ? [skillTool, imageTool] : [skillTool]
  const client: CanvasMcpClient = {
    listTools: async () => { input.signal.throwIfAborted(); return tools },
    callTool: async (name, args) => {
      input.signal.throwIfAborted()
      if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('拆解工具参数无效')
      const values = args as Record<string, unknown>
      if (name === skillTool.name) {
        const selected = values.skillId === undefined && !packaged ? input.skills[0] : input.skills.find(skill => skill.id === values.skillId)
        if (!selected) throw new Error('请选择本次拆解附带的 Skill。')
        const result = await readDraftResource(selected, values, textOnly, input.signal)
        const text = result.content?.[0]?.text
        const page = text && JSON.parse(text)
        if (onSkillRead && !reported.has(selected.id) && typeof page?.content === 'string') {
          reported.add(selected.id)
          onSkillRead(selected.id)
        }
        if (writingOnly && values.path === 'SKILL.md' && typeof page?.content === 'string') {
          if (page.offset <= readOffset) readOffset = Math.max(readOffset, page.offset + page.content.length)
          entryComplete = readOffset >= page.totalCharacters
        }
        return result
      }
      if (name !== imageTool.name) throw new Error('拆解会话仅能读取本轮 Skill 和参考图。')
      const ref = attachments.find(row => row.id === values.attachmentId)
      if (!ref) throw new Error('当前拆解没有此参考图。')
      const bytes = await readDramaReferenceImage(input.projectRoot, input.projectId, ref, input.signal)
      const image = await resizeAttachmentImage(bytes)
      input.signal.throwIfAborted()
      return { content: [{ type: 'image', data: image.bytes.toString('base64'), mimeType: 'image/jpeg' }] }
    },
  }
  return {
    instructions: [writingOnly
      ? `本次写词使用 ${input.skills[0].name}。先调用 oxlyc_read_draft_skill，path 为 SKILL.md，读到 complete。按照此 Skill 和用户要求交付写词结果。`
      : '按本条请求交付。需要补充资料时可返回本条约定的资料请求 JSON，或读取所附 Skill 及参考。场次拆分交付本段工作稿 JSON，单场补漏交付 candidates，单项写词交付成品提示词。校核、渲染和入库由应用执行。',
      draftResourceGuide,
      ...(writingOnly ? [writingCountGuide] : []),
      ...(packaged ? ['按 skillId 指定所选包。', JSON.stringify(input.skills.map(({ id, name }) => ({ skillId: id, name })))] : []),
    ].join('\n'),
    beginTurn: () => () => {},
    assertWritingEntryRead() {
      if (writingOnly && !entryComplete) throw new Error('所选智能体尚未完整读取写词 Skill 的 SKILL.md，请重试或选择其他智能体。')
    },
    mcpClient: writingOnly ? withWritingCharacterCount(client, input.signal) : client,
  }
}
