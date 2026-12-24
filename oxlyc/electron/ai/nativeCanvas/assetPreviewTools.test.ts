import { expect, it, vi } from 'vitest';
import { CANVAS_CHAT_ATTACHMENT_TOOL } from '../../shared/canvasAttachments';
import { assetPreviewTools } from './assetPreviewTools';
import { draftResourceIndex } from './draftSkillResources';
import { countWritingCharacters } from './workbuddyWritingTools';

it('bounds the inline filename index without cutting off paths or inlining references', () => {
  expect(draftResourceIndex([])).toBe('');
  expect(draftResourceIndex(['SKILL.md', '参考/灯光.md'])).toContain('["SKILL.md","参考/灯光.md"]');
  const large = draftResourceIndex(Array.from({ length: 260 }, (_, i) => 'references/scene-' + i + '.md'));
  expect(large).toContain('260');
  expect(large).toContain('path="."');
  expect(large).not.toContain('references/');
});

it('stops even local counting and discovery on cancellation, without opening a canvas connection', async () => {
  const abort = new AbortController(), downstream = vi.fn();
  const preview = assetPreviewTools({ skills: [], signal: abort.signal }, downstream);
  expect((await preview.listTools()).map(t => t.name)).toEqual([countWritingCharacters]);
  abort.abort(new Error('已停止'));
  await expect(preview.listTools()).rejects.toThrow('已停止');
  await expect(preview.callTool(countWritingCharacters, { texts: ['abc'] })).rejects.toThrow('已停止');
  expect(downstream).not.toHaveBeenCalled();
});

it('serves the preview image with its original receipt and rejects other handles and canvas edits', async () => {
  const image = { content: [{ type: 'image', mimeType: 'image/png', data: 'aW1hZ2U=' }] };
  const attachment = { name: CANVAS_CHAT_ATTACHMENT_TOOL, inputSchema: { type: 'object' } };
  const edit = { name: 'oxlyc_edit_canvas', inputSchema: { type: 'object' } };
  const callTool = vi.fn(async () => image);
  const input = { skills: [], signal: new AbortController().signal, attachments: [
    { id: 'ref', kind: 'image' as const, fileName: 'ref.png', contentType: 'image/png', url: 'oxlyc-local://asset/p/ref.png' },
  ] };
  const preview = assetPreviewTools(input, () => ({ listTools: async () => [attachment, edit], callTool }));
  expect(await preview.listTools()).toEqual([attachment, expect.objectContaining({ name: 'oxlyc_count_prompt_characters' })]);
  expect(await preview.callTool(attachment.name, { attachmentId: 'ref' })).toEqual(image);
  await expect(preview.callTool(attachment.name, { attachmentId: 'other' })).rejects.toThrow('本轮');
  await expect(preview.callTool(edit.name, { attachmentId: 'ref' })).rejects.toThrow('本轮');
  expect(callTool).toHaveBeenCalledExactlyOnceWith(attachment.name, { attachmentId: 'ref' });
});
