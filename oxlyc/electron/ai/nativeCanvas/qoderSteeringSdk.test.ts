import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { expect, it, vi } from 'vitest';
import * as current from '@qoder-ai/qoder-agent-sdk';
import * as legacy from 'qoder-sdk-legacy';
import type { QoderQueryFactory } from '../qoderAgent/workerLaunch';
import type { NativeCanvasTurnInput } from './runtime';
import { runQoderCanvasTurn } from './qoderRuntime';

// Use both shipped SDKs' actual query/streamInput implementations. Only the CLI
// boundary is simulated. No installed CLI, account or model service is required.
it.each([['daemon SDK', current], ['legacy SDK', legacy]] as const)('waits for consumption through the real %s framing', async (_name, sdk) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-qoder-stream-'));
  const signal = new AbortController();
  const ready = vi.fn<NonNullable<NativeCanvasTurnInput['onSteerReady']>>();
  const stream = new PassThrough({ objectMode: true });
  const inputs: current.SDKUserMessage[] = [];
  const messageId = randomUUID();
  let sessionId: string | undefined;
  const emit = (frame: object) => stream.write({ uuid: randomUUID(), session_id: sessionId, ...frame });
  const receipt = (state: string) => emit({ type: 'command_lifecycle', command_uuid: messageId, state });
  const transport: current.Transport = {
    async initialize() {}, isReady: () => !stream.destroyed, endInput() {}, close() { stream.end(); },
    async *readMessages() { for await (const frame of stream) yield frame; },
    write(value) {
      const frame = JSON.parse(value);
      if (frame.type === 'control_request') {
        expect(frame.request.subtype).toBe('initialize');
        emit({ type: 'control_response', response: { subtype: 'success', request_id: frame.request_id,
          response: { capabilities: ['msg_lifecycle_v1'], models: [{ value: 'test' }] } } });
      } else if (frame.type === 'user') {
        inputs.push(frame);
        if (inputs.length === 1) {
          emit({ type: 'system', subtype: 'init', capabilities: ['msg_lifecycle_v1'] });
          emit({ type: 'command_lifecycle', command_uuid: frame.uuid, state: 'started' });
        } else receipt('queued');
      }
    },
  };
  const createQuery: QoderQueryFactory = ({ prompt, options }) => {
    sessionId = options?.sessionId;
    const query = sdk.query as unknown as QoderQueryFactory;
    return query({ prompt, options: { auth: sdk.qodercliAuth(), sessionId, cwd: root, persistSession: false,
      transport: { create: () => transport }, controlRequestTimeoutMs: 1500,
      pathToQoderCLIExecutable: path.join(root, 'no-cli'), spawnQoderCLIProcess: () => { throw new Error('Unexpected CLI launch'); } } });
  };
  const turn = runQoderCanvasTurn({ agent: 'qoder', projectRoot: root, projectId: 'fixture', canvasId: 'canvas', threadId: 'chat',
    model: 'test', message: '写一首关于西湖的诗', assetFeedback: 'independent', signal: signal.signal, skills: [], onEvent: vi.fn(),
    onSteerReady: ready, onApproval: async () => false }, {
    resolveEntry: () => ({ hostExe: 'fixture', installDir: root }), createQuery,
    createMcpClient: () => { throw new Error('Unexpected canvas tool connection'); },
  });
  try {
    await Promise.race([turn, vi.waitFor(() => expect(ready.mock.calls[0]?.[0]).toBeTypeOf('function'), { timeout: 4000 })]);
    const accepted = vi.fn();
    const delivered = ready.mock.calls[0][0]!(messageId, '保留标题').then(accepted);
    await vi.waitFor(() => expect(inputs).toHaveLength(2));
    expect(inputs[1]).toMatchObject({ uuid: messageId, session_id: sessionId, priority: 'next', shouldQuery: false,
      message: { role: 'user', content: '保留标题' } });
    expect(accepted).not.toHaveBeenCalled();
    receipt('started');
    await delivered;
    expect(accepted).toHaveBeenCalledOnce();
    receipt('completed');
    emit({ type: 'result', subtype: 'success', is_error: false, result: '完成' });
    await expect(turn).resolves.toMatchObject({ text: '完成' });
    expect(inputs).toHaveLength(2);
  } finally {
    signal.abort();
    await turn.catch(() => {});
    stream.destroy();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  }
});
