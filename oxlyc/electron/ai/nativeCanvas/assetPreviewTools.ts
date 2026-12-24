import { CANVAS_CHAT_ATTACHMENT_TOOL, type CanvasAssistantAttachment } from '../../shared/canvasAttachments';
import type { CanvasMcpClient } from './mcpClient';
import type { NativeCanvasTurnInput } from './runtime';
import { isBoundWritingSkillId } from '../../shared/boundWritingSkillId';
import { draftResourceGuide, draftResourceTool, draftSkillTool, readDraftResource } from './draftSkillResources';
import { withWritingCharacterCount, writingCountGuide } from './workbuddyWritingTools';

type PreviewInput = Pick<NativeCanvasTurnInput, 'attachments' | 'priorDocuments' | 'signal' | 'skills'>;
export const assetPreviewInstructions = '按本条写词或微调要求，把完整成品直接作为本轮最终回复，保留指定的语言、格式和换行。要求返回 JSON 时只交付指定 JSON。仅使用本轮列出的应用工具，不运行本机命令或修改文件。';

function selectedWriter(input: PreviewInput) {
  if (input.skills.length === 1 && isBoundWritingSkillId(input.skills[0].id)) return input.skills[0];
}

export function assetPreviewGuidance(input: PreviewInput) {
  const writer = selectedWriter(input);
  return [assetPreviewInstructions, ...(writer ? [
    '所选写词 Skill 的入口已随本轮提供。' + draftResourceGuide,
  ] : []), writingCountGuide].join('\n');
}

export function writingAttachmentManifest(attachments: CanvasAssistantAttachment[] = [], prior: CanvasAssistantAttachment[] = []) {
  const references = [...attachments, ...prior].map(({ id, fileName, contentType }) => ({ attachmentId: id, fileName, contentType }));
  return references.length ? '本次参考资料，按需用 oxlyc_read_chat_attachment 读取：' + JSON.stringify(references) : '';
}

/** Preserve the regular attachment reader's image and file receipts, within this preview's handles. */
export function assetPreviewTools(input: PreviewInput, getClient: () => CanvasMcpClient): CanvasMcpClient {
  const handles = new Set([...(input.attachments ?? []), ...(input.priorDocuments ?? [])].map(file => file.id));
  const writer = selectedWriter(input);
  let client: CanvasMcpClient | undefined;
  const scoped = () => client ??= getClient();
  return withWritingCharacterCount({
    async listTools() {
      const tools = handles.size ? (await scoped().listTools()).filter(tool => tool.name === CANVAS_CHAT_ATTACHMENT_TOOL) : [];
      if (writer) tools.push(draftResourceTool([writer], false));
      return tools;
    },
    async callTool(name, args) {
      input.signal.throwIfAborted();
      if (writer && name === draftSkillTool && args && typeof args === 'object' && !Array.isArray(args)) {
        if ('skillId' in args && args.skillId !== writer.id) throw new Error('只能读取本轮选中的写词 Skill。');
        return readDraftResource(writer, args as Record<string, unknown>, false, input.signal);
      }
      if (name !== CANVAS_CHAT_ATTACHMENT_TOOL || !args || typeof args !== 'object' || !('attachmentId' in args)
        || typeof args.attachmentId !== 'string' || !handles.has(args.attachmentId)) throw new Error('写词预览只能读取本轮提供的参考附件。');
      return scoped().callTool(name, args);
    },
  }, input.signal);
}
