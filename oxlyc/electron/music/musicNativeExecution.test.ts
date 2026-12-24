import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { describe, it, expect, vi } from 'vitest';
const run = vi.hoisted(() => vi.fn(async () => ({ text: '{"ok":true}' })));
vi.mock('../ai/nativeCanvas/runtimes', () => ({ nativeRuntimes: { workbuddy: run } }));
import { runMusicNativeAnalysis } from './musicNativeExecution';
import { accountInUse } from '../ai/nativeCanvas/usage';
describe('music reuses the canvas native runtime', () => {
  it('passes music-only context, no canvas tools, and independent identities', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'music-native-scope-'));
    try {
      const runtime = { execution: { mode: 'native' as const, agent: 'workbuddy' as const, model: 'chosen' },
        model: 'chosen', selection: { source: 'workbuddy', model: 'chosen', label: 'WorkBuddy' } };
      const options = { root, signal: new AbortController().signal, onEvent: vi.fn() };
      const pending = runMusicNativeAnalysis(runtime, 'private script', options);
      expect(accountInUse('workbuddy')).toBe(true);
      await pending;
      expect(accountInUse('workbuddy')).toBe(false);
      await runMusicNativeAnalysis(runtime, 'another script', options);
      const [first] = run.mock.calls[0] as unknown as [import('../ai/nativeCanvas/runtime').NativeCanvasTurnInput];
      const [second] = run.mock.calls[1] as unknown as [import('../ai/nativeCanvas/runtime').NativeCanvasTurnInput];
      expect(first).toMatchObject({ scope: 'music', projectRoot: root, model: 'chosen', skills: [] });
      expect(first.threadId).not.toBe(second.threadId);
      expect(await first.execution!.mcpClient.listTools()).toEqual([]);
      await expect(first.execution!.mcpClient.callTool('oxlyc_edit_canvas', {})).rejects.toThrow('未授权');
      expect(await first.onApproval({ id: 'x', kind: 'command', description: 'unneeded command' })).toBe(false);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
});
