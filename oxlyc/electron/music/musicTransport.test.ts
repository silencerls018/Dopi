import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
vi.mock('../settings/settingsRoot', () => ({ getSettingsRoot: () => process.env.MUSIC_PIPE_TEST! }));
import { serveMusicPipe, requestMusicPipe } from './musicTransport';
describe('music execution pipe', () => {
  it('streams status and aborts the running Hermes turn when the requester cancels', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'music-pipe-')); vi.stubEnv('MUSIC_PIPE_TEST', root);
    let stopped!: () => void; const aborted = new Promise<void>(resolve => { stopped = resolve; });
    const server = await serveMusicPipe('host', async (payload, context) => {
      context.emit({ type: 'runtime-status', label: 'connected' });
      if (payload.action === 'analysis-hermes' && payload.prompt === 'cancel') {
        await new Promise<void>(resolve => context.signal.addEventListener('abort', () => { stopped(); resolve(); }, { once: true }));
      }
      return { text: 'result' };
    });
    try {
      const events: unknown[] = [];
      expect(await requestMusicPipe('host', { action: 'analysis-hermes', prompt: 'ok' }, 3000, { onEvent: event => events.push(event) })).toEqual({ text: 'result' });
      expect(events).toEqual([{ type: 'runtime-status', label: 'connected' }]);
      const controller = new AbortController();
      await expect(requestMusicPipe('host', { action: 'analysis-hermes', prompt: 'cancel' }, 3000,
        { signal: controller.signal, onEvent: () => controller.abort() })).rejects.toThrow('取消');
      await aborted;
    } finally { await new Promise<void>(resolve => server.close(() => resolve())); fs.rmSync(root, { recursive: true, force: true }); vi.unstubAllEnvs(); }
  });
});
