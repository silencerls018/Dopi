import type { WebContents } from 'electron';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { textProgressReporter } from './textStreamIpc';

vi.mock('electron', () => ({ ipcMain: {}, webContents: {} }));
afterEach(() => vi.restoreAllMocks());

describe('catalog response progress', () => {
  it('keeps reading a paid result if the window closes during a notification', () => {
    const target = { isDestroyed: () => false, send: () => { throw new Error('render frame disposed'); } };
    const count = textProgressReporter(target as unknown as WebContents, '00000000-0000-0000-0000-111111111111')!;
    expect(() => count(16384)).not.toThrow();
  });

  it('isolates concurrent audio byte and text counters and throttles IPC without dropping increments', () => {
    const sender = { isDestroyed: vi.fn(() => false), send: vi.fn() };
    const target = sender as unknown as WebContents;
    const audioId = '00000000-0000-0000-0000-111111111111';
    const textId = '00000000-0000-0000-0000-222222222222';
    const audio = textProgressReporter(target, audioId)!;
    const text = textProgressReporter(target, textId)!;
    const now = vi.spyOn(performance, 'now').mockReturnValue(0);
    audio(64);
    audio(512);
    text('晨雾');
    now.mockReturnValue(500);
    audio(1024);
    text(' rising');
    sender.isDestroyed.mockReturnValue(true);
    now.mockReturnValue(1000);
    audio(16);
    expect(sender.send.mock.calls).toEqual([
      ['oxlyc:tasks:text:count:' + audioId, 64],
      ['oxlyc:tasks:text:count:' + textId, 2],
      ['oxlyc:tasks:text:count:' + audioId, 1600],
      ['oxlyc:tasks:text:count:' + textId, 9],
    ]);
    expect(textProgressReporter(target, 'bad-channel')).toBeUndefined();
  });
});
