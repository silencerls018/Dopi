import { beforeEach, expect, it, vi } from 'vitest';
const { writeText, read, createFromBuffer } = vi.hoisted(() => ({
  writeText: vi.fn(), read: vi.fn(), createFromBuffer: vi.fn(),
}));
vi.mock('electron', () => ({ clipboard: { writeText, read }, nativeImage: { createFromBuffer } }));
import { handleDesktopBotClipboard } from './desktopBotClipboard';

beforeEach(() => { vi.resetAllMocks(); });
it('copies the exact prompt including whitespace, Unicode, newlines and its far-right tail', async () => {
  const text = '  光线与镜头 🪞\r\n' + 'wide prompt '.repeat(1000) + '\n--ar 3:4 --raw --s 120\n';
  await expect(handleDesktopBotClipboard({ action: 'write-text', text })).resolves.toBe(true);
  expect(writeText).toHaveBeenCalledExactlyOnceWith(text);
  expect(read).not.toHaveBeenCalled();
});
it('rejects malformed and oversized text before changing the clipboard', async () => {
  await expect(handleDesktopBotClipboard({ action: 'write-text', text: { toString: () => 'bad' } })).rejects.toThrow('文本');
  await expect(handleDesktopBotClipboard({ action: 'write-text', text: '中'.repeat(6 * 1024 * 1024) })).rejects.toThrow('过大');
  expect(writeText).not.toHaveBeenCalled();
});
it('propagates a native write failure instead of acknowledging success', async () => {
  writeText.mockRejectedValueOnce(new Error('clipboard unavailable'));
  await expect(handleDesktopBotClipboard({ action: 'write-text', text: 'prompt' })).rejects.toThrow('clipboard unavailable');
});
it('returns null for a non-image clipboard or invalid image', async () => {
  read.mockResolvedValueOnce([{ types: ['text/plain'] }]);
  await expect(handleDesktopBotClipboard({ action: 'read-image' })).resolves.toBeNull();
  read.mockResolvedValueOnce([{ types: ['image/png'], getType: async () => new Blob(['invalid']) }]);
  createFromBuffer.mockReturnValueOnce({ isEmpty: () => true });
  await expect(handleDesktopBotClipboard({ action: 'read-image' })).resolves.toBeNull();
});
it.each(['image/png', 'image/jpeg'])('normalizes %s to the PNG attachment contract', async type => {
  const getType = vi.fn().mockResolvedValue(new Blob(['source bytes']));
  read.mockResolvedValueOnce([{ types: ['text/plain'] }, { types: [type], getType }]);
  createFromBuffer.mockReturnValueOnce({ isEmpty: () => false, toPNG: () => Buffer.from('png bytes') });
  await expect(handleDesktopBotClipboard({ action: 'read-image' })).resolves.toBe('data:image/png;base64,cG5nIGJ5dGVz');
  expect(getType).toHaveBeenCalledExactlyOnceWith(type);
  expect(createFromBuffer).toHaveBeenCalledExactlyOnceWith(Buffer.from('source bytes'));
  expect(writeText).not.toHaveBeenCalled();
});
it('rejects oversized images both before and after conversion', async () => {
  const size = 20 * 1024 * 1024 + 1;
  read.mockResolvedValueOnce([{ types: ['image/png'], getType: async () => ({ size }) }]);
  await expect(handleDesktopBotClipboard({ action: 'read-image' })).rejects.toThrow('图片过大');
  expect(createFromBuffer).not.toHaveBeenCalled();
  read.mockResolvedValueOnce([{ types: ['image/jpeg'], getType: async () => new Blob(['jpeg']) }]);
  createFromBuffer.mockReturnValueOnce({ isEmpty: () => false, toPNG: () => Buffer.alloc(size) });
  await expect(handleDesktopBotClipboard({ action: 'read-image' })).rejects.toThrow('图片过大');
});
it('rejects unsupported clipboard reads', async () => {
  await expect(handleDesktopBotClipboard({ action: 'read-text' })).rejects.toThrow('Unsupported');
  await expect(handleDesktopBotClipboard({ action: 'clear' })).rejects.toThrow('Unsupported');
  expect(read).not.toHaveBeenCalled();
  expect(writeText).not.toHaveBeenCalled();
});
