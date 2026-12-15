import http from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorkBuddyMcpRelay } from './workbuddyMcpRelay';

const tools = [{ name: 'oxlyc_read_canvas', inputSchema: { type: 'object', properties: {} } }];
const controllers: AbortController[] = [];
function controller() { const value = new AbortController(); controllers.push(value); return value; }
afterEach(() => { for (const value of controllers.splice(0)) value.abort(); vi.restoreAllMocks(); });

describe('per-turn WorkBuddy MCP relay', () => {
  it('rebinds before publishing a port that Fetch would reject', async () => {
    const realAddress = http.Server.prototype.address;
    const address = vi.spyOn(http.Server.prototype, 'address').mockImplementationOnce(function (this: http.Server) {
      const value = realAddress.call(this);
      if (!value || typeof value === 'string') throw new Error('Expected a bound TCP listener');
      return { ...value, port: 6667 };
    });
    const relay = await createWorkBuddyMcpRelay({ listTools: async () => tools, callTool: vi.fn() }, tools, controller().signal);
    expect(address.mock.calls.length).toBeGreaterThan(1);
    expect(new URL(relay.server.url).port).not.toBe('6667');
    expect((await fetch(relay.server.url, { method: 'POST' })).status).toBe(401);
  });

  it('exposes only declared tools to its bearer and returns the real MCP result', async () => {
    const control = controller(), callTool = vi.fn(async () => ({ content: [{ type: 'text', text: 'receipt' }] }));
    const relay = await createWorkBuddyMcpRelay({ listTools: async () => tools, callTool }, tools, control.signal);
    const headers = Object.fromEntries(relay.server.headers.map(h => [h.name, h.value]));
    const request = (method: string, params?: unknown) => fetch(relay.server.url, { method: 'POST', headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    expect((await fetch(relay.server.url, { method: 'POST', body: '{}' })).status).toBe(401);
    expect((await fetch(relay.server.url, { method: 'POST', headers: { ...headers, Origin: 'https://untrusted.example' }, body: '{}' })).status).toBe(405);
    expect(await (await request('tools/list')).json()).toMatchObject({ result: { tools } }); await relay.listed;
    expect(await (await request('tools/call', { name: 'unknown', arguments: {} })).json()).toHaveProperty('error');
    expect(callTool).not.toHaveBeenCalled();
    expect(await (await request('tools/call', { name: tools[0].name, arguments: { id: 'node-1' } })).json()).toMatchObject({ result: { content: [{ text: 'receipt' }] } });
    expect(callTool).toHaveBeenCalledExactlyOnceWith('oxlyc_read_canvas', { id: 'node-1' });
    control.abort();
    await expect(request('tools/list')).rejects.toThrow();
  });

  it('closes a server even if cancellation rejects before its listening callback runs', async () => {
    const control = controller(), servers: http.Server[] = [], original = http.createServer;
    vi.spyOn(http, 'createServer').mockImplementation(((...args: Parameters<typeof http.createServer>) => {
      const server = original(...args); servers.push(server); return server;
    }) as typeof http.createServer);
    const pending = createWorkBuddyMcpRelay({ listTools: async () => tools, callTool: vi.fn() }, tools, control.signal);
    control.abort();
    await expect(pending).rejects.toThrow();
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(servers).toHaveLength(1); expect(servers[0].listening).toBe(false);
  });

  it('preserves Chinese tool arguments when HTTP chunks split a UTF-8 character', async () => {
    const control = controller(), callTool = vi.fn(async () => ({ content: [{ type: 'text', text: 'ok' }] }));
    const relay = await createWorkBuddyMcpRelay({ listTools: async () => tools, callTool }, tools, control.signal);
    const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tools[0].name, arguments: { text: '画布中文' } } }));
    const split = body.indexOf(Buffer.from('画')) + 1;
    await new Promise<void>((resolve, reject) => {
      const request = http.request(relay.server.url, { method: 'POST', headers: Object.fromEntries(relay.server.headers.map(h => [h.name, h.value])) }, response => {
        response.resume(); response.on('end', resolve);
      });
      request.on('error', reject); request.write(body.subarray(0, split));
      setTimeout(() => request.end(body.subarray(split)), 10);
    });
    expect(callTool).toHaveBeenCalledExactlyOnceWith('oxlyc_read_canvas', { text: '画布中文' });
  });

  it('aborts an in-flight receipt and does not let the old relay survive into a new turn', async () => {
    const control = controller(); let finish!: () => void, started!: () => void;
    const called = new Promise<void>(resolve => { started = resolve; });
    const callTool = vi.fn(async () => { started(); await new Promise<void>(resolve => { finish = resolve; }); return { content: [{ type: 'text', text: 'late receipt' }] }; });
    const relay = await createWorkBuddyMcpRelay({ listTools: async () => tools, callTool }, tools, control.signal);
    const headers = Object.fromEntries(relay.server.headers.map(h => [h.name, h.value]));
    const pending = fetch(relay.server.url, { method: 'POST', headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tools[0].name } }) });
    const rejected = expect(pending).rejects.toThrow();
    await called; control.abort(); finish(); await rejected;
    const next = await createWorkBuddyMcpRelay({ listTools: async () => tools, callTool }, tools, controller().signal);
    expect((await fetch(next.server.url, { method: 'POST', headers, body: '{}' })).status).toBe(401);
    expect(callTool).toHaveBeenCalledTimes(1);
  });
});
