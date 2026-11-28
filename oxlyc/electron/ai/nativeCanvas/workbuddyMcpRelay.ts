import { randomBytes, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import type { CanvasMcpClient, CanvasMcpTool } from './mcpClient';

/** Per-turn MCP transport. Its credential stays out of prompts; the host removes its temporary CLI config on exit. */
export async function createWorkBuddyMcpRelay(client: CanvasMcpClient, tools: CanvasMcpTool[], signal: AbortSignal,
  onTool: (name: string, active: boolean) => void = () => undefined) {
  signal.throwIfAborted();
  const token = randomBytes(32).toString('hex'), expected = Buffer.from(`Bearer ${token}`);
  const known = new Set(tools.map(tool => tool.name));
  let markListed!: () => void;
  const listed = new Promise<void>(resolve => { markListed = resolve; });
  let closed = false;
  const server = http.createServer(async (request, response) => {
    const provided = Buffer.from(request.headers.authorization || '');
    if (closed || signal.aborted || provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
      response.writeHead(401).end(); return;
    }
    if (request.url !== '/mcp' || request.headers.origin || request.method !== 'POST') { response.writeHead(405).end(); return; }
    let id: unknown;
    const reply = (payload: unknown, status = 200) => { if (!response.destroyed) response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(payload)); };
    try {
      let body = '';
      request.setEncoding('utf8');
      for await (const chunk of request) {
        body += String(chunk);
        if (body.length > 4 * 1024 * 1024) { response.writeHead(413).end(); request.destroy(); return; }
      }
      const frame = JSON.parse(body) as { id?: unknown; method?: string; params?: { name?: string; arguments?: unknown } };
      id = frame.id;
      if (signal.aborted || closed) { response.writeHead(410).end(); return; }
      if (id === undefined) { response.writeHead(202).end(); return; }
      let result: unknown;
      switch (frame.method) {
        case 'initialize': result = { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'oxlyc-native-canvas', version: '1.0.0' } }; break;
        case 'ping': result = {}; break;
        case 'tools/list': result = { tools }; markListed(); break;
        case 'tools/call': {
          const name = frame.params?.name;
          if (!name || !known.has(name)) throw new Error('Unknown scoped canvas tool');
          onTool(name, true);
          try { result = await client.callTool(name, frame.params?.arguments); }
          catch (error) { result = { isError: true, content: [{ type: 'text', text: error instanceof Error ? error.message : '画布工具调用失败' }] }; }
          finally { onTool(name, false); }
          break;
        }
        default: reply({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not available' } }); return;
      }
      if (!closed && !signal.aborted) reply({ jsonrpc: '2.0', id, result });
      else response.destroy();
    } catch { reply({ jsonrpc: '2.0', id: id ?? null, error: { code: -32602, message: 'Invalid canvas MCP request' } }); }
  });
  const close = () => {
    closed = true;
    server.closeAllConnections();
    // A cancellation may precede the async listen callback. Call close again from that callback;
    // a rejected consumer must never leave a late-listening relay alive.
    if (server.listening) server.close();
    signal.removeEventListener('abort', close);
  };
  signal.addEventListener('abort', close, { once: true });
  try {
    await new Promise<void>((resolve, reject) => {
      const cleanup = () => { server.off('error', fail); signal.removeEventListener('abort', abort); };
      const fail = (error: Error) => { cleanup(); reject(error); };
      const abort = () => { cleanup(); reject(new Error('已停止')); };
      signal.addEventListener('abort', abort, { once: true });
      server.once('error', fail);
      server.listen(0, '127.0.0.1', () => { cleanup(); if (closed || signal.aborted) { close(); reject(new Error('已停止')); } else resolve(); });
    });
    signal.throwIfAborted();
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('无法启动画布工具连接');
    return { server: { type: 'http', name: 'oxlyc_canvas', url: `http://127.0.0.1:${address.port}/mcp`, headers: [{ name: 'Authorization', value: `Bearer ${token}` }] }, listed, close };
  } catch (error) { close(); throw error; }
}
