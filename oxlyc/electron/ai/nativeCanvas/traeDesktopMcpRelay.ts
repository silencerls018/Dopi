import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import type { CanvasMcpClient, CanvasMcpResult, CanvasMcpTool } from './mcpClient';

const MAX_BODY_BYTES = 4 * 1024 * 1024;
const MAX_CALLS = 512;
const MAX_RECEIPT_BYTES = 32 * 1024 * 1024;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function identifier(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 512 && value.trim() === value;
}

function canonical(value: unknown, depth = 0): string {
  if (depth > 64) throw new Error('Canvas tool arguments are too deeply nested');
  if (Array.isArray(value)) return `[${value.map(item => canonical(item, depth + 1)).join(',')}]`;
  if (record(value)) return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key], depth + 1)}`).join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}

function toolError(message: string): CanvasMcpResult {
  return { isError: true, content: [{ type: 'text', text: message }] };
}

export type TraeDesktopNativeCallMetadata = {
  chatSessionId: string;
  messageId: string;
  callId?: string;
  planItemId?: string;
};

/** One turn's transport; the desktop's native metadata, rather than model arguments, identifies its owner. */
export async function createTraeDesktopMcpRelay(
  client: CanvasMcpClient,
  tools: CanvasMcpTool[],
  signal: AbortSignal,
  onToolActivity: (name: string, active: boolean) => void = () => undefined,
  getOwnedSessionId: () => string | undefined,
  onNativeCall?: (metadata: TraeDesktopNativeCallMetadata) => void,
) {
  signal.throwIfAborted();
  const authorization = `Bearer ${randomBytes(32).toString('hex')}`;
  const expected = Buffer.from(authorization);
  const known = new Set(tools.map(tool => tool.name));
  // Entries are never evicted during a turn: a lost HTTP receipt must not repeat a mutation.
  const calls = new Map<string, { fingerprint: string; receipt: Promise<string> }>();
  let closed = false, owner: string | undefined, receiptBytes = 0;
  const assertActive = (sessionId?: string) => {
    if (closed || signal.aborted) throw new Error('画布工具回合已停止');
    if (sessionId !== undefined && getOwnedSessionId() !== sessionId) throw new Error('画布工具聊天已切换');
  };
  const activity = (name: string, active: boolean) => {
    try { onToolActivity(name, active); } catch { /* UI reporting cannot authorize or retry tools. */ }
  };
  const server = http.createServer(async (request, response) => {
    const provided = Buffer.from(request.headers.authorization || '');
    if (closed || signal.aborted || provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
      response.writeHead(401).end(); return;
    }
    if (request.url !== '/mcp' || request.headers.origin || request.method !== 'POST') {
      response.writeHead(405).end(); return;
    }
    let id: string | number | null = null;
    const reply = (payload: unknown) => {
      if (!response.destroyed) response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(payload));
    };
    try {
      const chunks: Buffer[] = [];
      let bytes = 0;
      for await (const chunk of request) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        bytes += buffer.byteLength;
        if (bytes > MAX_BODY_BYTES) { response.writeHead(413).end(); request.destroy(); return; }
        chunks.push(buffer);
      }
      const frame: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      assertActive();
      if (!record(frame) || frame.jsonrpc !== '2.0' || typeof frame.method !== 'string') throw new Error('Invalid MCP frame');
      if (frame.id === undefined) { response.writeHead(202).end(); return; }
      if (frame.id !== null && typeof frame.id !== 'string' && typeof frame.id !== 'number') throw new Error('Invalid MCP request id');
      id = frame.id;
      let result: unknown;
      switch (frame.method) {
        case 'initialize':
          result = { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'oxlyc-trae-canvas', version: '1.0.0' } };
          break;
        case 'ping': result = {}; break;
        case 'tools/list': result = { tools }; break;
        case 'tools/call': {
          const params = frame.params;
          if (!record(params) || typeof params.name !== 'string' || !known.has(params.name)) throw new Error('Unknown scoped canvas tool');
          if (params.arguments !== undefined && !record(params.arguments)) throw new Error('Canvas tool arguments must be an object');
          const meta = params._meta;
          const currentOwner = getOwnedSessionId();
          if (!identifier(currentOwner) || !record(meta) || meta.chatSessionId !== currentOwner) throw new Error('Unowned canvas tool session');
          if (owner !== undefined && owner !== currentOwner) throw new Error('A canvas relay cannot change its owner');
          // Some native paths have a plan item but no separate callId. Never fall back to the HTTP request id.
          const callId = identifier(meta.callId) ? meta.callId : meta.planItemId;
          if (!identifier(meta.messageId) || !identifier(callId)) throw new Error('Missing native canvas tool call identity');
          owner = currentOwner;
          const key = JSON.stringify([currentOwner, meta.messageId, callId]);
          const args = params.arguments ?? {};
          const fingerprint = createHash('sha256').update(canonical([params.name, args])).digest('hex');
          let call = calls.get(key);
          if (call && call.fingerprint !== fingerprint) throw new Error('Native tool identity reused with different arguments');
          try {
            onNativeCall?.({ chatSessionId: currentOwner, messageId: meta.messageId,
              ...(identifier(meta.callId) ? { callId: meta.callId } : {}),
              ...(identifier(meta.planItemId) ? { planItemId: meta.planItemId } : {}) });
          } catch { /* Read-only diagnostics cannot authorize, fail, or retry tools. */ }
          assertActive(currentOwner);
          if (!call) {
            if (calls.size >= MAX_CALLS || receiptBytes >= MAX_RECEIPT_BYTES) throw new Error('Canvas turn tool receipt limit reached');
            const name = params.name;
            // Defer execution until the entry is stored, so concurrent HTTP retries share this promise.
            const receipt = Promise.resolve().then(async () => {
              assertActive(currentOwner);
              let output: CanvasMcpResult;
              activity(name, true);
              try { assertActive(currentOwner); output = await client.callTool(name, args); }
              catch (error) { output = toolError(error instanceof Error ? error.message : '画布工具调用失败'); }
              finally { activity(name, false); }
              let serialized = JSON.stringify(output);
              if (receiptBytes + Buffer.byteLength(serialized) > MAX_RECEIPT_BYTES) {
                serialized = JSON.stringify(toolError('工具调用已结束，但回执超过本轮容量；请读取画布确认结果，勿重复提交修改'));
                receiptBytes = MAX_RECEIPT_BYTES;
              } else receiptBytes += Buffer.byteLength(serialized);
              return serialized;
            });
            call = { fingerprint, receipt };
            calls.set(key, call);
          }
          result = JSON.parse(await call.receipt);
          assertActive(currentOwner);
          break;
        }
        default: reply({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not available' } }); return;
      }
      assertActive();
      reply({ jsonrpc: '2.0', id, result });
    } catch (error) {
      if (closed || signal.aborted) response.destroy();
      else reply({ jsonrpc: '2.0', id, error: { code: -32602, message: error instanceof Error ? error.message : 'Invalid canvas MCP request' } });
    }
  });
  const close = () => {
    closed = true;
    server.closeAllConnections();
    if (server.listening) server.close();
    calls.clear();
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
      server.listen(0, '127.0.0.1', () => {
        cleanup();
        if (closed || signal.aborted) { close(); reject(new Error('已停止')); } else resolve();
      });
    });
    signal.throwIfAborted();
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('无法启动 TRAE 画布工具连接');
    return { url: `http://127.0.0.1:${address.port}/mcp`, headers: { Authorization: authorization }, close };
  } catch (error) { close(); throw error; }
}
