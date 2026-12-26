import http from 'node:http';
import { listenCanvasRelay } from './listenCanvasRelay';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCanvasMcpClient } from './mcpClient';
import { LEGACY_CANVAS_TOOL } from './mcpClientProtocol';
import { beginCanvasAssistantTurn, scopedCanvasParams, verifyCanvasScopeToken } from '../../capabilityCore/canvasAssistantScope';
import { createMcpProtocol } from '../../capabilityCore/mcpProtocol';
import { validateHttpFrame } from '../../capabilityCore/mcpHttpBinding';
import { LEGACY_VERSIONS, MODERN_VERSION, modernResult } from '../../capabilityCore/mcpVersions';
import { CANVAS_ASSISTANT_METHODS } from '../../shared/canvasAssistant';

const state = vi.hoisted(() => ({ port: 0 }));
vi.mock('../../capabilityCore/lockfile', () => ({ readMcpPort: () => state.port }));
vi.mock('../../capabilityCore/security', () => ({ readToken: () => 'native-canvas-test-only-secret' }));
let server: http.Server | undefined;
afterEach(async () => {
  vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs();
  server?.closeAllConnections();
  if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
  server = undefined;
});
async function listen(handle: (req: http.IncomingMessage, res: http.ServerResponse, body: Record<string, unknown>) => void) {
  server = http.createServer((req, res) => {
    let body = ''; req.on('data', data => { body += data; });
    req.on('end', () => handle(req, res, JSON.parse(body)));
  });
  state.port = await listenCanvasRelay(server, new AbortController().signal);
}
function discovery(id: unknown) {
  return { jsonrpc: '2.0', id, result: modernResult('server/discover', {
    supportedVersions: [MODERN_VERSION, ...LEGACY_VERSIONS], capabilities: { tools: {} },
  }) };
}
function afterDiscovery(next: (signal: AbortSignal) => Promise<unknown>) {
  const fetchMock = vi.fn(async (_url, options: RequestInit) => {
    const { method, id } = JSON.parse(options.body as string);
    if (method === 'server/discover') return Response.json(discovery(id));
    expect(method).toBe('tools/call');
    return next(options.signal!);
  });
  vi.stubGlobal('fetch', fetchMock); state.port = 12345;
  return fetchMock;
}
describe('native canvas HTTP tool transport', () => {
  it('shares modern discovery for concurrent direct calls and listing, preserving conditions and scoped receipts', async () => {
    const scope = { projectId: 'race-project', canvasId: 'race-canvas' }, release = beginCanvasAssistantTurn(scope);
    const methods: string[] = [], ids = new Set<unknown>(), submitted: unknown[] = [];
    const receipt = { content: [{ type: 'text', text: 'preview' }], structuredContent: { changed: false }, isError: false };
    await listen((req, res, body) => {
      methods.push(String(body.method)); ids.add(body.id);
      expect(validateHttpFrame(req, body)).toBeUndefined();
      if (body.method === 'server/discover') return void res.end(JSON.stringify(discovery(body.id)));
      if (body.method === 'tools/call') submitted.push((body.params as { arguments: unknown }).arguments);
      const payload = body.method === 'tools/call' ? receipt : { tools: [{ name: 'oxlyc_edit_canvas', inputSchema: { type: 'object' } }] };
      res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: modernResult(String(body.method), payload) }));
    });
    try {
      const client = createCanvasMcpClient(scope, new AbortController().signal);
      const values = { dryRun: true, ifRevision: 'current' };
      const preview = client.callTool('oxlyc_edit_canvas', values);
      values.dryRun = false;
      const [ack, tools] = await Promise.all([preview, client.listTools(), client.callTool('oxlyc_read_canvas', { context: {} })]);
      expect(ack).toEqual(receipt);
      expect(tools[0][LEGACY_CANVAS_TOOL]).toBeUndefined();
      expect(methods[0]).toBe('server/discover');
      expect(methods.slice(1).sort()).toEqual(['tools/call', 'tools/call', 'tools/list']);
      expect(ids.size).toBe(4);
      expect(submitted).toContainEqual({ projectId: scope.projectId, dryRun: true, ifRevision: 'current' });
      expect(submitted).toContainEqual({ projectId: scope.projectId, context: {} });
    } finally { release(); }
  });

  it.each([
    { status: 200, error: { code: -32601, message: '未实现的方法: server/discover' } },
    { status: 404, error: { code: -32601, message: 'Method not found' } },
    { status: 400, error: { code: -32022, message: 'Unsupported', data: { requested: MODERN_VERSION, supported: ['2025-11-25'] } } },
  ])('initializes a legacy desktop once on explicit discovery refusal (HTTP $status), blocks unsafe writes', async ({ status, error }) => {
    const scope = { projectId: 'legacy-project', canvasId: 'legacy-canvas' }, release = beginCanvasAssistantTurn(scope);
    const methods: string[] = [];
    const tools = [{ name: 'oxlyc_read_canvas', inputSchema: { type: 'object', properties: {} } }];
    await listen((req, res, body) => {
      methods.push(String(body.method));
      const frame = { jsonrpc: '2.0', id: body.id };
      if (body.method === 'server/discover') return void res.writeHead(status).end(JSON.stringify({ ...frame, error }));
      expect(req.headers['mcp-method']).toBeUndefined();
      expect(req.headers['mcp-name']).toBeUndefined();
      expect(body.params).not.toHaveProperty('_meta');
      expect(req.headers['mcp-protocol-version']).toBe(body.method === 'initialize' ? undefined : '2025-11-25');
      if (body.method === 'notifications/initialized') {
        expect(body).not.toHaveProperty('id');
        return void res.writeHead(202).end();
      }
      if (body.method === 'tools/call') expect(body.params).toEqual({ name: 'oxlyc_read_canvas', arguments: { projectId: scope.projectId } });
      const result = body.method === 'initialize' ? { protocolVersion: '2025-11-25', capabilities: { tools: {} } }
        : body.method === 'tools/list' ? { tools } : { content: [] };
      res.end(JSON.stringify({ ...frame, result }));
    });
    try {
      const client = createCanvasMcpClient(scope, new AbortController().signal);
      await Promise.all([{ dryRun: true }, { ifRevision: 'abc' }, { dry_run: true }, { 'IF-Revision': 'abc' }].map(args =>
        expect(client.callTool('oxlyc_edit_canvas', args)).rejects.toThrow('本次未执行')));
      await expect(client.callTool('oxlyc_delete_nodes', { dryRun: true })).rejects.toThrow('本次未执行');
      await expect(client.callTool('oxlyc_read_canvas', { context: {} })).rejects.toThrow('context');
      await expect(client.callTool('oxlyc_read_canvas', {})).resolves.toEqual({ content: [] });
      const listed = await client.listTools();
      expect(listed[0][LEGACY_CANVAS_TOOL]).toBe(true);
      expect(JSON.stringify(listed)).toBe(JSON.stringify(tools));
      expect(methods).toEqual(['server/discover', 'initialize', 'notifications/initialized', 'tools/call', 'tools/list']);
    } finally { release(); }
  });

  it.each([
    { status: 403, error: { code: -32601, message: 'access denied' } },
    { status: 500, error: { code: -32601, message: 'internal error' } },
    { status: 400, error: { code: -32020, message: 'header mismatch' } },
    { status: 400, error: { code: -32022, message: 'unsupported', data: { requested: MODERN_VERSION, supported: ['2025-06-18'] } } },
    { status: 200, error: { code: -32601, message: 'wrong ID' }, id: 'other' },
    { status: 200, result: { resultType: 'complete', supportedVersions: [MODERN_VERSION], capabilities: {} } },
    { status: 200, result: { resultType: 'input_required', supportedVersions: [MODERN_VERSION], capabilities: { tools: {} } } },
  ])('never downgrades on untrusted discovery or missing capabilities (case %#)', async ({ status, ...frame }) => {
    const scope = { projectId: 'guard-project', canvasId: 'guard-canvas' }, release = beginCanvasAssistantTurn(scope);
    const methods: unknown[] = [];
    await listen((_req, res, body) => {
      methods.push(body.method);
      res.writeHead(status).end(JSON.stringify({ jsonrpc: '2.0', id: body.id, ...frame }));
    });
    try {
      const client = createCanvasMcpClient(scope, new AbortController().signal);
      await expect(client.callTool('oxlyc_edit_canvas', {})).rejects.toThrow();
      expect(methods).toEqual(['server/discover']);
    } finally { release(); }
  });

  it('can rediscover after a failed probe, hides reflected credentials and never renegotiates after a write rejection', async () => {
    const scope = { projectId: 'retry-project', canvasId: 'retry-canvas' }, release = beginCanvasAssistantTurn(scope);
    const methods: unknown[] = [];
    await listen((req, res, body) => {
      methods.push(body.method);
      if (methods.length === 1) return void res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id,
        error: { code: -32601, message: req.headers.authorization } }));
      if (body.method === 'server/discover') return void res.end(JSON.stringify(discovery(body.id)));
      res.writeHead(404).end(JSON.stringify({ jsonrpc: '2.0', id: body.id, error: { code: -32601, message: 'unknown method' } }));
    });
    try {
      const client = createCanvasMcpClient(scope, new AbortController().signal);
      await expect(client.callTool('bad\nname', {})).rejects.toThrow('名称无效');
      await expect(client.listTools()).rejects.toThrow('响应与请求不匹配');
      await expect(client.callTool('oxlyc_edit_canvas', {})).rejects.toThrow('404');
      expect(methods).toEqual(['server/discover', 'server/discover', 'tools/call']);
    } finally { release(); }
  });

  it('does not accept a response intended for another request or retry a possible write', async () => {
    const scope = { projectId: 'match-project', canvasId: 'match-canvas' }, release = beginCanvasAssistantTurn(scope);
    const received = vi.fn();
    await listen((_request, response, body) => {
      if (body.method === 'server/discover') return void response.end(JSON.stringify(discovery(body.id)));
      expect(body.method).toBe('tools/call');
      received();
      response.end(JSON.stringify({ jsonrpc: '2.0', id: 'other-call', result: { content: [] } }));
    });
    try {
      const client = createCanvasMcpClient(scope, new AbortController().signal);
      await expect(client.callTool('oxlyc_set_node_prompt', {})).rejects.toThrow('响应与请求不匹配');
      expect(received).toHaveBeenCalledOnce();
    } finally { release(); }
  });

  it('uses only the scoped endpoint and rejects an old client under a new lease', async () => {
    const scope = { projectId: 'mcp-project', canvasId: 'mcp-canvas' };
    const release = beginCanvasAssistantTurn(scope), requests: string[] = [], argumentsReceived: unknown[] = [];
    await listen((req, res, body) => {
      requests.push(String(body.method));
      expect(req.url).toBe('/mcp/canvas');
      expect(req.headers.accept).toBe('application/json, text/event-stream');
      expect(validateHttpFrame(req, body)).toBeUndefined();
      expect(req.headers['mcp-protocol-version']).toBe(MODERN_VERSION);
      expect(req.headers['mcp-method']).toBe(body.method);
      expect(req.headers['mcp-name']).toBe(body.method === 'tools/call' ? 'oxlyc_read_canvas' : undefined);
      expect((body.params as { _meta: object })._meta).toMatchObject({
        'io.modelcontextprotocol/protocolVersion': MODERN_VERSION,
        'io.modelcontextprotocol/clientCapabilities': {},
        'io.modelcontextprotocol/clientInfo': { name: 'oxlyc-native-canvas' },
      });
      expect(JSON.stringify(body)).not.toContain(String(req.headers.authorization).slice(7));
      const signed = verifyCanvasScopeToken(String(req.headers.authorization).replace(/^Bearer /, ''));
      expect(signed?.turnLease).toBeTruthy();
      if (body.method === 'tools/call') argumentsReceived.push((body.params as { arguments: unknown }).arguments);
      const protocol = createMcpProtocol({ send: () => {}, isAppOpen: () => true, allowedMethods: CANVAS_ASSISTANT_METHODS,
        invoke: async (method, params) => { scopedCanvasParams(signed!, method, params);
          return { nodes: [{ id: 'node-1', title: 'actual canvas', prompt: '' }], edges: [], groups: [] }; } });
      protocol.collectResponse(frame => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(frame)); });
      protocol.handleIncoming(body);
    });
    const client = createCanvasMcpClient(scope, new AbortController().signal);
    try {
      const tools = await client.listTools(), read = tools.find(tool => tool.name === 'oxlyc_read_canvas')!;
      expect(read.inputSchema.required).not.toContain('projectId');
      expect(read.inputSchema.properties).not.toHaveProperty('projectId');
      expect(JSON.stringify(await client.callTool('oxlyc_read_canvas', {}))).toContain('actual canvas');
      expect(argumentsReceived).toEqual([{ projectId: scope.projectId }]);
      await expect(client.callTool('oxlyc_read_canvas', { projectId: 'foreign' })).rejects.toThrow('其他项目');
      await expect(client.callTool('oxlyc_read_canvas', { canvasId: 'foreign' })).rejects.toThrow('其他画布');
      expect(argumentsReceived).toHaveLength(1);
      release();
      const nextRelease = beginCanvasAssistantTurn(scope);
      try { expect(await client.callTool('oxlyc_read_canvas', {})).toMatchObject({ isError: true }); }
      finally { nextRelease(); }
      expect(requests).toEqual(['server/discover', 'tools/list', 'tools/call', 'tools/call']);
    } finally { release(); }
  });
  it('aborts an in-flight HTTP request when the turn is stopped', async () => {
    const scope = { projectId: 'abort-project', canvasId: 'abort-canvas' }, release = beginCanvasAssistantTurn(scope);
    const received = vi.fn();
    await listen(() => { received(); });
    const abort = new AbortController(), client = createCanvasMcpClient(scope, abort.signal);
    try {
      const running = client.listTools(), checked = expect(running).rejects.toThrow();
      await vi.waitFor(() => expect(received).toHaveBeenCalled());
      abort.abort(); await checked;
    } finally { release(); }
  });
  it('does not initialize or submit any pending operation on discovery timeout', async () => {
    vi.useFakeTimers(); state.port = 12345;
    const scope = { projectId: 'probe-timeout', canvasId: 'probe-timeout' }, release = beginCanvasAssistantTurn(scope);
    const fetchMock = vi.fn((_url, options: RequestInit) => new Promise((_resolve, reject) => {
      options.signal!.addEventListener('abort', () => reject(options.signal!.reason), { once: true });
    }));
    vi.stubGlobal('fetch', fetchMock);
    try {
      const client = createCanvasMcpClient(scope, new AbortController().signal);
      const checked = Promise.all([client.listTools(), client.callTool('oxlyc_delete_nodes', { nodeIds: ['one'] })]
        .map(task => expect(task).rejects.toThrow('发现超时，本次未执行')));
      await vi.advanceTimersByTimeAsync(30_000); await checked;
      expect(fetchMock).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
    } finally { release(); }
  });
  it('bounds ordinary tools through response-body reads and does not retry a possible write', async () => {
    vi.useFakeTimers();
    const scope = { projectId: 'timeout-project', canvasId: 'timeout-canvas' }, release = beginCanvasAssistantTurn(scope);
    const source = new AbortController();
    let requestSignal!: AbortSignal;
    const fetchMock = afterDiscovery(async signal => {
      requestSignal = signal;
      return { ok: true, text: () => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })) };
    });
    const client = createCanvasMcpClient(scope, source.signal);
    try {
      const checked = expect(client.callTool('oxlyc_set_node_prompt', { nodeId: 'node', prompt: 'changed' })).rejects.toThrow('操作可能已生效');
      await vi.advanceTimersByTimeAsync(29_999);
      expect(requestSignal.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1); await checked;
      expect(requestSignal.aborted).toBe(true);
      expect(source.signal.aborted).toBe(false);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(vi.getTimerCount()).toBe(0);
    } finally { release(); }
  });
  it('allows generation confirmation and polling beyond the ordinary limit while remaining cancellable', async () => {
    vi.useFakeTimers();
    const scope = { projectId: 'generate-project', canvasId: 'generate-canvas' }, release = beginCanvasAssistantTurn(scope);
    const source = new AbortController();
    let requestSignal!: AbortSignal;
    const fetchMock = afterDiscovery(signal => new Promise((_resolve, reject) => {
      requestSignal = signal;
      requestSignal.addEventListener('abort', () => reject(requestSignal.reason), { once: true });
    }));
    try {
      const client = createCanvasMcpClient(scope, source.signal);
      const checked = expect(client.callTool('oxlyc_generate', { intent: 'video' })).rejects.toThrow('user-stop');
      await vi.advanceTimersByTimeAsync(6 * 60_000);
      expect(requestSignal.aborted).toBe(false);
      source.abort(new Error('user-stop')); await checked;
      expect(vi.getTimerCount()).toBe(0);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally { release(); }
  });
  it('honors the configured slow-generation polling window then returns an uncertain-result error', async () => {
    vi.useFakeTimers(); vi.stubEnv('OXLYC_POLL_TIMEOUT_MS', String(20 * 60_000));
    const scope = { projectId: 'slow-project', canvasId: 'slow-canvas' }, release = beginCanvasAssistantTurn(scope);
    let requestSignal!: AbortSignal;
    const fetchMock = afterDiscovery(signal => new Promise((_resolve, reject) => {
      requestSignal = signal;
      requestSignal.addEventListener('abort', () => reject(requestSignal.reason), { once: true });
    }));
    try {
      const checked = expect(createCanvasMcpClient(scope, new AbortController().signal).callTool('oxlyc_generate', {})).rejects.toThrow('避免重复提交生成');
      await vi.advanceTimersByTimeAsync(24 * 60_000);
      expect(requestSignal.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(60_000); await checked;
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(vi.getTimerCount()).toBe(0);
    } finally { release(); }
  });
});
