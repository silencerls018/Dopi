import { flowLabel } from './assetFlowLabels'
import type { BoundWritingSkill, WritingSkillResource } from '../../../electron/shared/dramaSkill'
import { CANVAS_ATTACHMENT_LIMIT, type CanvasAssistantAttachment } from '../../../electron/shared/canvasAttachments'
import { getDesktopBridge } from '../../desktop/bridge'

/** A text-only connection has no local filesystem. The host services explicit file requests
 * against the same immutable package that a filesystem-enabled agent would open. */
export async function readWritingSkillFiles(input: {
  projectId: string; skill: BoundWritingSkill; task: string; signal: AbortSignal; draftToken?: string
  send: (message: string, attachments?: CanvasAssistantAttachment[]) => Promise<string>
  attachments?: CanvasAssistantAttachment[]
}) {
  const bridge = getDesktopBridge()?.dramaAssets
  if (!bridge?.readWritingSkillFile) throw new Error(flowLabel('当前桌面端无法读取 Skill 文件。'))
  const files = new Map<string, WritingSkillResource>()
  let wanted = ['SKILL.md']
  for (;;) {
    const previous = files.size
    for (const path of wanted) {
      input.signal.throwIfAborted()
      if (files.has(path)) continue
      const file = await bridge.readWritingSkillFile(input.projectId, input.skill.id, path, input.draftToken)
      input.signal.throwIfAborted()
      if (path === 'SKILL.md' && (file.path !== path || !('text' in file) || !file.text.trim())) {
        throw new Error(flowLabel('无法读取所选 Skill 的 SKILL.md 正文，请检查写词目录。'))
      }
      files.set(file.path, file)
    }
    if (files.size === previous) throw new Error(flowLabel('写词模型重复请求已提供的 Skill 文件，无法继续。'))
    const attachments = [...(input.attachments ?? [])]
    const sections = [...files.values()].map(file => {
      if ('attachment' in file) {
        attachments.push({ ...file.attachment, id: 'skill-resource-' + (attachments.length + 1) })
        return file.path + '（图像附件 ' + attachments.length + '）'
      }
      return file.path + '\n' + ('text' in file ? file.text : file.entries.join('\n'))
    })
    if (attachments.length > CANVAS_ATTACHMENT_LIMIT) throw new Error(flowLabel('所读 Skill 图像超过当前连接的附件上限，请选择支持文件的智能体。'))
    input.signal.throwIfAborted()
    const reply = await input.send([
      '已激活 Skill ' + input.skill.name + '。下方已提供完整的 SKILL.md 和本次已读资料，直接使用。只请求尚未提供且本次需要的文件。',
      '需要文件或目录时单独返回 {"readSkillFile":"相对于 Skill 根目录的路径"}，也可一次提供路径数组。宿主会返回真实内容。此连接可以读取文件，无法运行包内脚本；若任务必须运行脚本，请返回 {"skillError":"缺少的能力及所需文件"}。',
      ...sections, input.task,
    ].join('\n\n'), attachments.length ? attachments : undefined)
    input.signal.throwIfAborted()
    let action
    try { action = JSON.parse(reply.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '')) }
    catch { return reply }
    if (typeof action?.skillError === 'string' && action.skillError.trim()) throw new Error(action.skillError)
    if (!action || typeof action !== 'object' || !Object.prototype.hasOwnProperty.call(action, 'readSkillFile')) return reply
    wanted = typeof action.readSkillFile === 'string' ? [action.readSkillFile] : action.readSkillFile
    if (!Array.isArray(wanted) || !wanted.length || wanted.some(path => typeof path !== 'string' || !path.trim())) {
      throw new Error(flowLabel('写词模型请求的 Skill 文件路径无效。'))
    }
  }
}
