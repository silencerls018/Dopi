import http from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTraeDesktopMcpRelay } from './traeDesktopMcpRelay';
import type { CanvasMcpClient } from './mcpClient';

const tools = [{ name: 'oxlyc_edit_canvas', inputSchema: { type: 'object', properties: {} } }];
const controllers: AbortController[] = [];
function controller() { const value = new AbortController(); controllers.push(value); return value; }
afterEach(() => { for (const value of controllers.splice(0)) value.abort(); vi.restoreAllMocks(); });
const meta = { chatSessionId: 'own-session', messageId: 'own-message', callId: 'native-call' };
async function setup(callTool = vi.fn<CanvasMcpClient['callTool']>(async () => ({ content: [{ type: 'text', text: 'real receipt' }] })),
  owner: () => string | undefined = () => meta.chatSessionId, onTool = vi.fn(), onNativeCall = vi.fn()) {
  const control = controller();
  const relay = await createTraeDesktopMcpRelay({ listTools: async () => tools, callTool }, tools, control.signal, onTool, owner, onNativeCall);
  let id = 0;
  const request = (method: string, params?: unknown) => fetch(relay.url, { method: 'POST', headers: relay.headers,
    body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
  const call = (overrides: Record<string, unknown> = {}) => request('tools/call', { name: tools[0].name, arguments: { text: '画布' }, _meta: meta, ...overrides });
  return { control, relay, request, call, callTool, onTool, onNativeCall };
}

describe('TRAE desktop per-turn MCP relay', () => {
  it('reports only validated native identity fields without exposing arguments or unrelated metadata', async () => {
    const test = await setup();
    await test.call({ _meta: { ...meta, chatSessionId: 'other-session' } });
    await test.call({ _meta: { ...meta, callId: undefined } });
    expect(test.onNativeCall).not.toHaveBeenCalled();
    const native = { ...meta, planItemId: 'plan-item' };
    expect(await (await test.call({ _meta: { ...native, authorization: 'private', modelExtraConfig: { private: true } } })).json()).toHaveProperty('result');
    expect(test.onNativeCall).toHaveBeenCalledExactlyOnceWith(native);
    await test.call({ arguments: { changed: true } });
    expect(test.onNativeCall).toHaveBeenCalledTimes(1);
    test.onNativeCall.mockImplementation(() => { throw new Error('diagnostic failure'); });
    expect(await (await test.call()).json()).toHaveProperty('result');
    expect(test.callTool).toHaveBeenCalledTimes(1);
  });

  it('allows metadata discovery before binding, but rejects unowned and incomplete native calls', async () => {
    let owner: string | undefined;
    const test = await setup(undefined, () => owner);
    expect((await test.request('initialize')).status).toBe(200);
    expect(await (await test.request('tools/list')).json()).toMatchObject({ result: { tools } });
    expect(await (await test.call()).json()).toHaveProperty('error');
    owner = meta.chatSessionId;
    for (const _meta of [undefined, {}, { ...meta, chatSessionId: 'user-chat' }, { ...meta, messageId: undefined }, { ...meta, callId: undefined }]) {
      expect(await (await test.call({ _meta })).json()).toHaveProperty('error');
    }
    expect(test.callTool).not.toHaveBeenCalled();
    expect(await (await test.call()).json()).toMatchObject({ result: { content: [{ text: 'real receipt' }] } });
    expect(test.callTool).toHaveBeenCalledExactlyOnceWith(tools[0].name, { text: '画布' });
    owner = 'second-chat';
    expect(await (await test.call({ _meta: { ...meta, chatSessionId: owner } })).json()).toHaveProperty('error');
    expect(test.callTool).toHaveBeenCalledTimes(1);
  });

  it('requires its bearer and refuses browser requests and undeclared tools', async () => {
    const test = await setup();
    expect((await fetch(test.relay.url, { method: 'POST', body: '{}' })).status).toBe(401);
    expect((await fetch(test.relay.url, { method: 'POST', headers: { ...test.relay.headers, Origin: 'https://example.test' }, body: '{}' })).status).toBe(405);
    expect(await (await test.call({ name: 'unknown' })).json()).toHaveProperty('error');
    expect(await (await test.call({ arguments: [] })).json()).toHaveProperty('error');
    expect(test.callTool).not.toHaveBeenCalled();
  });

  it('coalesces concurrent retries and replays the original receipt even with a new HTTP request id', async () => {
    let finish!: () => void, began!: () => void;
    const started = new Promise<void>(resolve => { began = resolve; });
    const test = await setup(vi.fn(async () => { began(); await new Promise<void>(resolve => { finish = resolve; }); return { content: [{ type: 'text', text: 'changed once' }] }; }));
    const first = test.call({ arguments: { a: 1, b: 2 } });
    await started;
    const second = test.call({ arguments: { b: 2, a: 1 } });
    finish();
    for (const response of await Promise.all([first, second])) expect(await response.json()).toMatchObject({ result: { content: [{ text: 'changed once' }] } });
    expect(await (await test.call({ arguments: { a: 1, b: 2 } })).json()).toMatchObject({ result: { content: [{ text: 'changed once' }] } });
    expect(await (await test.call({ arguments: { a: 3, b: 2 } })).json()).toHaveProperty('error');
    expect(test.callTool).toHaveBeenCalledTimes(1);
    expect(test.onTool.mock.calls).toEqual([[tools[0].name, true], [tools[0].name, false]]);
  });

  it('caches uncertain tool errors instead of silently resubmitting a mutation', async () => {
    const test = await setup(vi.fn(async () => { throw new Error('操作可能已生效'); }));
    for (let retry = 0; retry < 2; retry++) expect(await (await test.call()).json()).toMatchObject({ result: { isError: true, content: [{ text: '操作可能已生效' }] } });
    expect(test.callTool).toHaveBeenCalledTimes(1);
  });

  it('accepts a real MCP SDK client and preserves its native metadata through the transport', async () => {
    const test = await setup();
    const client = new Client({ name: 'desktop-transport-test', version: '1.0.0' });
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(test.relay.url), { requestInit: { headers: test.relay.headers } }));
      expect((await client.listTools()).tools).toEqual(tools);
      expect(await client.callTool({ name: tools[0].name, arguments: { text: 'SDK真实请求' }, _meta: meta }))
        .toMatchObject({ content: [{ text: 'real receipt' }] });
      expect(test.callTool).toHaveBeenCalledExactlyOnceWith(tools[0].name, { text: 'SDK真实请求' });
    } finally { await client.close(); }
  });

  it('does not repeat a completed mutation after the first HTTP connection loses its receipt', async () => {
    let finish!: () => void, began!: () => void;
    const started = new Promise<void>(resolve => { began = resolve; });
    const test = await setup(vi.fn(async () => { began(); await new Promise<void>(resolve => { finish = resolve; }); return { content: [{ type: 'text', text: 'committed' }] }; }));
    const first = http.request(test.relay.url, { method: 'POST', headers: test.relay.headers });
    first.on('error', () => {});
    first.end(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tools[0].name, arguments: { text: '画布' }, _meta: meta } }));
    await started; first.destroy(); finish();
    expect(await (await test.call()).json()).toMatchObject({ result: { content: [{ text: 'committed' }] } });
    expect(test.callTool).toHaveBeenCalledTimes(1);
  });

  it('uses a native plan item as the retry identity and distinguishes separate messages', async () => {
    const test = await setup();
    const _meta = { ...meta, callId: undefined, planItemId: 'plan-item' };
    await test.call({ _meta }); await test.call({ _meta });
    await test.call({ _meta: { ..._meta, messageId: 'next-message' } });
    expect(test.callTool).toHaveBeenCalledTimes(2);
  });

  it('preserves split UTF-8 input and ignores tool notifications without request identities', async () => {
    const test = await setup();
    const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tools[0].name, arguments: { text: '画布中文' }, _meta: meta } }));
    const split = body.indexOf(Buffer.from('画')) + 1;
    await new Promise<void>((resolve, reject) => {
      const req = http.request(test.relay.url, { method: 'POST', headers: test.relay.headers }, res => { res.resume(); res.on('end', resolve); });
      req.on('error', reject); req.write(body.subarray(0, split)); setImmediate(() => req.end(body.subarray(split)));
    });
    const notification = await fetch(test.relay.url, { method: 'POST', headers: test.relay.headers,
      body: JSON.stringify({ jsonrpc: '2.0', method: 'tools/call', params: { name: tools[0].name, _meta: meta } }) });
    expect(notification.status).toBe(202);
    expect(test.callTool).toHaveBeenCalledExactlyOnceWith(tools[0].name, { text: '画布中文' });
  });

  it('rechecks cancellation after activity callbacks and never executes a stopped request', async () => {
    const control = controller(), callTool = vi.fn(), onTool = vi.fn((_name, active) => { if (active) control.abort(); });
    const relay = await createTraeDesktopMcpRelay({ listTools: async () => tools, callTool }, tools, control.signal, onTool, () => meta.chatSessionId);
    await expect(fetch(relay.url, { method: 'POST', headers: relay.headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tools[0].name, _meta: meta } }) })).rejects.toThrow();
    expect(callTool).not.toHaveBeenCalled();
  });

  it('drops late receipts and closes the transport on cancellation', async () => {
    let finish!: () => void, began!: () => void;
    const started = new Promise<void>(resolve => { began = resolve; });
    const test = await setup(vi.fn(async () => { began(); await new Promise<void>(resolve => { finish = resolve; }); return { content: [{ type: 'text', text: 'late' }] }; }));
    const pending = test.call(); const rejected = expect(pending).rejects.toThrow();
    await started; test.control.abort(); finish(); await rejected;
    await expect(test.request('tools/list')).rejects.toThrow();
    expect(test.callTool).toHaveBeenCalledTimes(1);
  });

  it('does not leave a late-listening server after immediate cancellation', async () => {
    const control = controller(), servers: http.Server[] = [], original = http.createServer;
    vi.spyOn(http, 'createServer').mockImplementation(((...args: Parameters<typeof http.createServer>) => {
      const server = original(...args); servers.push(server); return server;
    }) as typeof http.createServer);
    const pending = createTraeDesktopMcpRelay({ listTools: async () => tools, callTool: vi.fn() }, tools, control.signal, vi.fn(), () => meta.chatSessionId);
    control.abort(); await expect(pending).rejects.toThrow();
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(servers).toHaveLength(1); expect(servers[0].listening).toBe(false);
  });
});
