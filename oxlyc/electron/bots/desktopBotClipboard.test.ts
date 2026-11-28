import { beforeEach, expect, it, vi } from 'vitest';
const { writeText, readImage } = vi.hoisted(() => ({ writeText: vi.fn(), readImage: vi.fn() }));
vi.mock('electron', () => ({ clipboard: { writeText, readImage } }));
import { handleDesktopBotClipboard } from './desktopBotClipboard';

beforeEach(() => { writeText.mockReset(); readImage.mockReset(); });
it('copies the exact prompt including whitespace, Unicode, newlines and its far-right tail', () => {
  const text = '  光线与镜头 🪞\r\n' + 'wide prompt '.repeat(1000) + '\n--ar 3:4 --raw --s 120\n';
  expect(handleDesktopBotClipboard({ action: 'write-text', text })).toBe(true);
  expect(writeText).toHaveBeenCalledExactlyOnceWith(text);
});
it('rejects malformed and oversized text before changing the clipboard', () => {
  expect(() => handleDesktopBotClipboard({ action: 'write-text', text: { toString: () => 'bad' } })).toThrow('文本');
  expect(() => handleDesktopBotClipboard({ action: 'write-text', text: '中'.repeat(6 * 1024 * 1024) })).toThrow('过大');
  expect(writeText).not.toHaveBeenCalled();
});
it('propagates a native write failure instead of acknowledging success', () => {
  writeText.mockImplementation(() => { throw new Error('clipboard unavailable'); });
  expect(() => handleDesktopBotClipboard({ action: 'write-text', text: 'prompt' })).toThrow('clipboard unavailable');
});
it('reads image bytes only on an explicit image action, with an empty result when none exists', () => {
  readImage.mockReturnValueOnce({ isEmpty: () => true });
  expect(handleDesktopBotClipboard({ action: 'read-image' })).toBeNull();
  readImage.mockReturnValueOnce({ isEmpty: () => false, toPNG: () => Buffer.from('png bytes') });
  expect(handleDesktopBotClipboard({ action: 'read-image' })).toBe('data:image/png;base64,cG5nIGJ5dGVz');
  expect(writeText).not.toHaveBeenCalled();
});
it('rejects oversized images and unsupported clipboard reads', () => {
  readImage.mockReturnValueOnce({ isEmpty: () => false, toPNG: () => Buffer.alloc(33 * 1024 * 1024) });
  expect(() => handleDesktopBotClipboard({ action: 'read-image' })).toThrow('图片过大');
  expect(() => handleDesktopBotClipboard({ action: 'read-text' })).toThrow('Unsupported');
  expect(() => handleDesktopBotClipboard({ action: 'clear' })).toThrow('Unsupported');
  expect(writeText).not.toHaveBeenCalled();
});
