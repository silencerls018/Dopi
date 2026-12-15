import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { CodexRpc, safeCodexError, type RpcChild, type RpcLaunch } from './rpcClient';

vi.mock('../../catalog/codexCli', () => ({
  buildCodexSpawnInvocation: (command: string, args: string[]) => ({ command, args }),
  buildCodexSpawnEnv: () => ({}),
}));

describe('Codex RPC pipe decoding', () => {
  it('keeps a single provider label and redacts credentials when an RPC error crosses multiple boundaries', () => {
    const error = safeCodexError('Codex: Bearer secret-value');
    expect(safeCodexError(error).message).toBe('Codex：Bearer [redacted]');
  });
  it('preserves Chinese characters split across stdout chunks in responses and streamed notifications', async () => {
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
      exitCode: null, signalCode: null, kill: vi.fn(() => true) }) as unknown as RpcChild;
    const rpc = new CodexRpc('fixture', undefined, (() => child) as unknown as RpcLaunch);
    const streamed = vi.fn(); rpc.onFrame = streamed;
    const splitChinese = (frame: unknown) => {
      const bytes = Buffer.from(JSON.stringify(frame) + '\n');
      const split = bytes.indexOf(Buffer.from('画')) + 1;
      child.stdout.write(bytes.subarray(0, split));
      child.stdout.write(bytes.subarray(split, split + 1));
      child.stdout.write(bytes.subarray(split + 1));
    };
    try {
      const response = rpc.request('fixture', {});
      splitChinese({ id: 1, result: { title: '画布中文' } });
      await expect(response).resolves.toEqual({ title: '画布中文' });
      splitChinese({ method: 'item/agentMessage/delta', params: { delta: '画布中文' } });
      expect(streamed).toHaveBeenCalledExactlyOnceWith({ method: 'item/agentMessage/delta', params: { delta: '画布中文' } });
    } finally { rpc.close(); }
  });
});
