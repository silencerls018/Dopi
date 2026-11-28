import fs from 'node:fs/promises'
import { isArchiveFile, readArchiveFiles } from '../files/archiveReader'
import { describeNativeSkill, skillPackageFromFiles, readLegacyPackage } from '../ai/nativeCanvas/skillPackage'
import { installNativeCanvasSkillPackage } from '../ai/nativeCanvas/skills'
import { CANVAS_ATTACHMENT_FILE_MAX_BYTES } from '../shared/canvasAttachments'
import { assertCanvasAssistantTurn, installCanvasAttachmentOnce, resolveCanvasAssistantAttachment } from './canvasAssistantScope'
import { resolveCanvasAttachmentFile } from './canvasAttachmentReader'

/** Install into the shared canvas library only. No agent config, scripts or dependencies are executed. */
export function installCanvasSkillAttachment(params: Record<string, unknown>, dependencies: {
  resolve?: typeof resolveCanvasAttachmentFile; install?: typeof installNativeCanvasSkillPackage
} = {}) {
  return installCanvasAttachmentOnce(params, async () => {
    const { attachment, signal } = resolveCanvasAssistantAttachment(params)
    const file = await (dependencies.resolve || resolveCanvasAttachmentFile)(attachment, String(params.projectId))
    const stat = await fs.stat(file)
    if (!stat.isFile() || stat.size > CANVAS_ATTACHMENT_FILE_MAX_BYTES) throw new Error('Skill 附件超过 30 MB 读取上限')
    const bytes = await fs.readFile(file, { signal })
    if (bytes.byteLength > CANVAS_ATTACHMENT_FILE_MAX_BYTES) throw new Error('Skill 附件超过 30 MB 读取上限')
    const pkg = isArchiveFile(attachment.fileName, bytes)
      ? skillPackageFromFiles(await readArchiveFiles(bytes, signal, attachment.fileName), attachment.fileName)
      : /\.json$/i.test(attachment.fileName) ? describeNativeSkill(readLegacyPackage(bytes), attachment.fileName)
      : /\.md$/i.test(attachment.fileName)
        ? describeNativeSkill([{ relativePath: 'SKILL.md', bytes }], attachment.fileName)
        : (() => { throw new Error('这个文件不能作为 Skill 安装：请上传包含 SKILL.md 的压缩包、Markdown 文件或 oxlyc-skill-v1 JSON 包。') })()
    signal.throwIfAborted(); assertCanvasAssistantTurn(params)
    const { skill } = (dependencies.install || installNativeCanvasSkillPackage)(pkg)
    return { ok: true, skill, instruction: `已安装「${skill.name}」到共享画布 Skill 库，Hermes 和本机智能体均可选择。安装未执行包内脚本或安装外部依赖。点击 Skill 选择后用于下一条消息，发送后自动取消。` }
  })
}
