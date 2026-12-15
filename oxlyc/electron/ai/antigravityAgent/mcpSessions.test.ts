import { describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createAntigravityMcpSessions } from './mcpSessions';
import { startAntigravityMcpBridge } from './mcpBridge';
import { nativeDecisionPrompt } from '../nativeDecisionSessions';
import type { QoderAgentLaunchInput } from '../qoderAgent/workerLaunch';
import type { ChatMessage } from '../qoderAgent/continuousSession';
import type { ChatToolCall } from '../qoderAgent/toolBridge';

const entry = { hostExe: '/agy', installDir: '/' };
const selection = { required: false, tools: [{ type: 'function' as const, function: { name: 'read_file',
  parameters: { type: 'object', $defs: { file: { type: 'string' } },
    properties: { path: { $ref: '#/$defs/file' } }, required: ['path'] } } }] };
const initial: ChatMessage[] = [{ role: 'user', content: '读取中文.txt' }];
type BridgeConfig = Awaited<ReturnType<typeof startAntigravityMcpBridge>>['config'];
async function connect(config: BridgeConfig['mcpServers']['hermes']) {
  const client = new Client({ name: 'native-peer', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(config.url), { requestInit: { headers: config.headers } }));
  return client;
}
const configFor = (input: QoderAgentLaunchInput) => (input.mcpConfig as BridgeConfig).mcpServers.hermes;
const append = (messages: ChatMessage[], calls: ChatToolCall[], receipt: string) => [...messages,
  { role: 'assistant', content: null, tool_calls: calls },
  ...calls.map(call => ({ role: 'tool', tool_call_id: call.id, content: receipt }))];

describe('Antigravity official MCP through the Hermes executor', () => {
  it('advertises original schemas, authenticates, and keeps calls pending for the real receipt', async () => {
    const captured: ChatToolCall[] = [];
    const bridge = await startAntigravityMcpBridge(selection.tools, call => captured.push(call));
    const config = bridge.config.mcpServers.hermes;
    const client = await connect(config);
    try {
      expect((await fetch(config.url, { method: 'POST' })).status).toBe(401);
      expect((await client.listTools()).tools[0].inputSchema).toEqual(selection.tools[0].function.parameters);
      const completed = vi.fn();
      const waiting = client.callTool({ name: 'read_file', arguments: { path: '中文.txt' } }).then(completed);
      await vi.waitFor(() => expect(captured).toHaveLength(1));
      expect(captured[0].function).toEqual({ name: 'read_file', arguments: '{"path":"中文.txt"}' });
      expect(completed).not.toHaveBeenCalled();
      bridge.deliver(captured[0].id, 'REAL_RECEIPT\n中文');
      await waiting;
      expect(completed).toHaveBeenCalledExactlyOnceWith({ content: [{ type: 'text', text: 'REAL_RECEIPT\n中文' }] });
      expect(() => bridge.deliver(captured[0].id, 'duplicate')).toThrow('待处理');
      expect((await client.callTool({ name: 'unknown', arguments: {} })).isError).toBe(true);
      expect(captured).toHaveLength(1);
    } finally { await client.close(); await bridge.close(); }
  });

  it('delivers parallel requests by Hermes call ID even when result order differs', async () => {
    const captured: ChatToolCall[] = [];
    const bridge = await startAntigravityMcpBridge(selection.tools, call => captured.push(call));
    const client = await connect(bridge.config.mcpServers.hermes);
    try {
      const one = client.callTool({ name: 'read_file', arguments: { path: 'one' } });
      const two = client.callTool({ name: 'read_file', arguments: { path: 'two' } });
      await vi.waitFor(() => expect(captured).toHaveLength(2));
      for (const call of [...captured].reverse()) bridge.deliver(call.id, JSON.parse(call.function.arguments).path);
      expect((await one).content).toEqual([{ type: 'text', text: 'one' }]);
      expect((await two).content).toEqual([{ type: 'text', text: 'two' }]);
    } finally { await client.close(); await bridge.close(); }
  });

  it('returns large real receipts through official MCP resources without executing another Hermes tool', async () => {
    const captured: ChatToolCall[] = [];
    const onActivity = vi.fn();
    const bridge = await startAntigravityMcpBridge(selection.tools, call => captured.push(call), { onActivity });
    const client = await connect(bridge.config.mcpServers.hermes);
    try {
      expect((await client.listResources()).resources.length).toBeGreaterThan(0);
      const pending = client.callTool({ name: 'read_file', arguments: { path: 'large' } });
      await vi.waitFor(() => expect(captured).toHaveLength(1));
      const receipt = '真实结果😀'.repeat(1000) + 'EXACT_END';
      bridge.deliver(captured[0].id, receipt);
      const response = await pending;
      const block = Array.isArray(response.content) ? response.content[0] : undefined;
      if (block?.type !== 'text' || typeof block.text !== 'string') throw Error('Missing MCP resource pointer');
      let uri = JSON.parse(block.text).hermes_result_resource, restored = '';
      while (uri) {
        const resource = (await client.readResource({ uri })).contents[0];
        if (!resource || !('text' in resource)) throw Error('Missing MCP resource text');
        const page = JSON.parse(resource.text);
        restored += page.text; uri = page.next_uri;
      }
      expect(restored).toBe(receipt);
      expect(captured).toHaveLength(1);
      expect(onActivity.mock.calls.length).toBeGreaterThan(2);
    } finally { await client.close(); await bridge.close(); }
  });

  it('keeps one native worker waiting while Hermes executes and sends its result back', async () => {
    const worker = vi.fn(async (_entry, input: QoderAgentLaunchInput, emit) => {
      const client = await connect(configFor(input));
      try {
        const receipt = await client.callTool({ name: 'read_file', arguments: { path: '中文.txt' } });
        expect(receipt.content).toEqual([{ type: 'text', text: 'REAL_RESULT' }]);
        emit({ type: 'text', text: '已收到真实结果' });
      } finally { await client.close(); }
    });
    const pool = createAntigravityMcpSessions({ runWorker: worker, log: () => {} });
    const text = vi.fn();
    const run = (messages: ChatMessage[]) => pool.run(entry, nativeDecisionPrompt(messages, ''), 'role',
      text, new AbortController().signal, 2000, selection, 'model-a', messages);
    try {
      const calls = (await run(initial))!;
      expect(text).not.toHaveBeenCalled();
      expect(await run(append(initial, calls, 'REAL_RESULT'))).toBeUndefined();
      expect(worker).toHaveBeenCalledTimes(1);
      expect(text).toHaveBeenCalledExactlyOnceWith('已收到真实结果');
    } finally { await pool.close(); }
  });

  it('closes the old MCP wait when the model changes, then carries history into the new model', async () => {
    const models: string[] = [];
    const worker = vi.fn(async (_entry, input: QoderAgentLaunchInput, emit) => {
      models.push(input.model!);
      const client = await connect(configFor(input));
      const cancel = () => { void client.close(); };
      input.signal!.addEventListener('abort', cancel, { once: true });
      try {
        if (input.model === 'model-b') {
          expect(input.prompt).toContain('RECEIPT_FROM_A');
          const result = await client.callTool({ name: 'read_file', arguments: { path: 'after-switch' } });
          expect(result.content).toEqual([{ type: 'text', text: 'RECEIPT_FROM_B' }]);
          emit({ type: 'text', text: 'done' });
        } else await client.callTool({ name: 'read_file', arguments: { path: 'before-switch' } });
      } finally { input.signal!.removeEventListener('abort', cancel); await client.close(); }
    });
    const pool = createAntigravityMcpSessions({ runWorker: worker, log: () => {} });
    const run = (messages: ChatMessage[], model: string) => pool.run(entry, nativeDecisionPrompt(messages, ''),
      'role', () => {}, new AbortController().signal, 2000, selection, model, messages);
    try {
      const first = (await run(initial, 'model-a'))!;
      const history = append(initial, first, 'RECEIPT_FROM_A');
      const second = (await run(history, 'model-b'))!;
      expect(second[0].function.arguments).toBe('{"path":"after-switch"}');
      expect(await run(append(history, second, 'RECEIPT_FROM_B'), 'model-b')).toBeUndefined();
      expect(models).toEqual(['model-a', 'model-b']);
    } finally { await pool.close(); }
  });

  it('cancellation closes the official MCP transport and never reports a successful receipt', async () => {
    const captured: ChatToolCall[] = [];
    const bridge = await startAntigravityMcpBridge(selection.tools, call => captured.push(call));
    const client = await connect(bridge.config.mcpServers.hermes);
    const waiting = client.callTool({ name: 'read_file', arguments: { path: 'cancel' } })
      .then(result => result.isError, () => true);
    await vi.waitFor(() => expect(captured).toHaveLength(1));
    await bridge.close();
    expect(await waiting).toBe(true);
    expect(() => bridge.deliver(captured[0].id, 'late')).toThrow();
    await client.close();
  });
});
