import { CANVAS_CHAT_ATTACHMENT_TOOL, type CanvasAssistantAttachment } from '../../shared/canvasAttachments';
import type { CanvasMcpClient } from './mcpClient';
import type { NativeCanvasTurnInput } from './runtime';

export const assetPreviewInstructions = '按照本次资产资料、写词规则和选中的 Skill 生成图片提示词。按需读取本次参考附件和 Skill 包内文件，脚本限本轮隔离工作目录。完整成品直接作为最终回复，保留任务要求的语言、格式和换行。';

export function writingAttachmentManifest(attachments: CanvasAssistantAttachment[] = [], prior: CanvasAssistantAttachment[] = []) {
  const references = [...attachments, ...prior].map(({ id, fileName, contentType }) => ({ attachmentId: id, fileName, contentType }));
  return references.length ? '本次参考资料，按需用 oxlyc_read_chat_attachment 读取：' + JSON.stringify(references) : '';
}

/** Preserve the regular attachment reader's image and file receipts, within this preview's handles. */
export function assetPreviewTools(input: Pick<NativeCanvasTurnInput, 'attachments' | 'priorDocuments' | 'signal'>, getClient: () => CanvasMcpClient): CanvasMcpClient {
  const handles = new Set([...(input.attachments ?? []), ...(input.priorDocuments ?? [])].map(file => file.id));
  let client: CanvasMcpClient | undefined;
  const scoped = () => client ??= getClient();
  return {
    listTools: async () => handles.size ? (await scoped().listTools()).filter(tool => tool.name === CANVAS_CHAT_ATTACHMENT_TOOL) : [],
    async callTool(name, args) {
      input.signal.throwIfAborted();
      if (name !== CANVAS_CHAT_ATTACHMENT_TOOL || !args || typeof args !== 'object' || !('attachmentId' in args)
        || typeof args.attachmentId !== 'string' || !handles.has(args.attachmentId)) throw new Error('写词预览只能读取本轮提供的参考附件。');
      return scoped().callTool(name, args);
    },
  };
}
