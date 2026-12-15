import { expect, it, vi } from 'vitest';
import { CANVAS_CHAT_ATTACHMENT_TOOL } from '../../shared/canvasAttachments';
import { assetPreviewTools } from './assetPreviewTools';

it('serves the preview image with its original receipt and rejects other handles and canvas edits', async () => {
  const image = { content: [{ type: 'image', mimeType: 'image/png', data: 'aW1hZ2U=' }] };
  const attachment = { name: CANVAS_CHAT_ATTACHMENT_TOOL, inputSchema: { type: 'object' } };
  const edit = { name: 'oxlyc_edit_canvas', inputSchema: { type: 'object' } };
  const callTool = vi.fn(async () => image);
  const input = { signal: new AbortController().signal, attachments: [
    { id: 'ref', kind: 'image' as const, fileName: 'ref.png', contentType: 'image/png', url: 'oxlyc-local://asset/p/ref.png' },
  ] };
  const preview = assetPreviewTools(input, () => ({ listTools: async () => [attachment, edit], callTool }));
  expect(await preview.listTools()).toEqual([attachment]);
  expect(await preview.callTool(attachment.name, { attachmentId: 'ref' })).toEqual(image);
  await expect(preview.callTool(attachment.name, { attachmentId: 'other' })).rejects.toThrow('本轮');
  await expect(preview.callTool(edit.name, { attachmentId: 'ref' })).rejects.toThrow('本轮');
  expect(callTool).toHaveBeenCalledExactlyOnceWith(attachment.name, { attachmentId: 'ref' });
});
