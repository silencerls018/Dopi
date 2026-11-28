import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCanvasMcpClient } from './mcpClient';
import { beginCanvasAssistantTurn, scopedCanvasParams, verifyCanvasScopeToken } from '../../capabilityCore/canvasAssistantScope';
import { createMcpProtocol } from '../../capabilityCore/mcpProtocol';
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
  await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve));
  state.port = (server.address() as AddressInfo).port;
}
describe('native canvas HTTP tool transport', () => {
  it('uses only the scoped endpoint and rejects an old client under a new lease', async () => {
    const scope = { projectId: 'mcp-project', canvasId: 'mcp-canvas' };
    const release = beginCanvasAssistantTurn(scope), requests: string[] = [], argumentsReceived: unknown[] = [];
    await listen((req, res, body) => {
      requests.push(String(body.method));
      expect(req.url).toBe('/mcp/canvas');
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
      expect(requests).toEqual(['initialize', 'tools/list', 'tools/call', 'tools/call']);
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
  it('bounds ordinary tools through response-body reads and does not retry a possible write', async () => {
    vi.useFakeTimers();
    const scope = { projectId: 'timeout-project', canvasId: 'timeout-canvas' }, release = beginCanvasAssistantTurn(scope);
    const source = new AbortController();
    let requestSignal!: AbortSignal;
    const fetchMock = vi.fn(async (_url, options: RequestInit) => {
      requestSignal = options.signal!;
      return { ok: true, json: () => new Promise((_resolve, reject) => requestSignal.addEventListener('abort', () => reject(requestSignal.reason), { once: true })) };
    });
    vi.stubGlobal('fetch', fetchMock); state.port = 12345;
    const client = createCanvasMcpClient(scope, source.signal);
    try {
      const checked = expect(client.callTool('oxlyc_set_node_prompt', { nodeId: 'node', prompt: 'changed' })).rejects.toThrow('操作可能已生效');
      await vi.advanceTimersByTimeAsync(29_999);
      expect(requestSignal.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1); await checked;
      expect(requestSignal.aborted).toBe(true);
      expect(source.signal.aborted).toBe(false);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
    } finally { release(); }
  });
  it('allows generation confirmation and polling beyond the ordinary limit while remaining cancellable', async () => {
    vi.useFakeTimers();
    const scope = { projectId: 'generate-project', canvasId: 'generate-canvas' }, release = beginCanvasAssistantTurn(scope);
    const source = new AbortController();
    let requestSignal!: AbortSignal;
    const fetchMock = vi.fn((_url, options: RequestInit) => new Promise((_resolve, reject) => {
      requestSignal = options.signal!;
      requestSignal.addEventListener('abort', () => reject(requestSignal.reason), { once: true });
    }));
    vi.stubGlobal('fetch', fetchMock); state.port = 12345;
    try {
      const client = createCanvasMcpClient(scope, source.signal);
      const checked = expect(client.callTool('oxlyc_generate', { intent: 'video' })).rejects.toThrow('user-stop');
      await vi.advanceTimersByTimeAsync(6 * 60_000);
      expect(requestSignal.aborted).toBe(false);
      source.abort(new Error('user-stop')); await checked;
      expect(vi.getTimerCount()).toBe(0);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally { release(); }
  });
  it('honors the configured slow-generation polling window then returns an uncertain-result error', async () => {
    vi.useFakeTimers(); vi.stubEnv('OXLYC_POLL_TIMEOUT_MS', String(20 * 60_000));
    const scope = { projectId: 'slow-project', canvasId: 'slow-canvas' }, release = beginCanvasAssistantTurn(scope);
    let requestSignal!: AbortSignal;
    const fetchMock = vi.fn((_url, options: RequestInit) => new Promise((_resolve, reject) => {
      requestSignal = options.signal!;
      requestSignal.addEventListener('abort', () => reject(requestSignal.reason), { once: true });
    }));
    vi.stubGlobal('fetch', fetchMock); state.port = 12345;
    try {
      const checked = expect(createCanvasMcpClient(scope, new AbortController().signal).callTool('oxlyc_generate', {})).rejects.toThrow('避免重复提交生成');
      await vi.advanceTimersByTimeAsync(24 * 60_000);
      expect(requestSignal.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(60_000); await checked;
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
    } finally { release(); }
  });
});
