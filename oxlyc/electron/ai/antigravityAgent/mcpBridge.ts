import http from 'node:http';
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema, ListResourcesRequestSchema,
  ListResourceTemplatesRequestSchema, ReadResourceRequestSchema, type CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { toolAlias, type ChatTool, type ChatToolCall } from '../qoderAgent/toolBridge';
import type { QoderAgentLaunchInput } from '../qoderAgent/workerLaunch';
import { HermesMcpResources, prepareHermesMcpPrompt } from './mcpResources';

/** Official MCP SDK transport. This endpoint only hands requests to the existing
 * Hermes loop and holds the RPC open until that executor supplies its receipt. */
export const startAntigravityMcpBridge = async (tools: ChatTool[], onCall: (call: ChatToolCall) => void,
  options: { onActivity?: () => void; onResource?: (operation: 'list' | 'read') => void } = {}) => {
  const token = randomBytes(32).toString('hex');
  const aliases = new Map(tools.map(tool => [toolAlias(tool.function.name), tool.function]));
  const pending = new Map<string, (result: CallToolResult) => void>();
  const connections = new Set<Server>();
  const resources = new HermesMcpResources();
  const schemaIndex = resources.add('tool schema index', JSON.stringify([...aliases].map(([name, fn]) => ({
    name, uri: resources.add(`tool schema ${name}`, JSON.stringify(fn), false),
  }))));
  let closed = false;
  const server = http.createServer((req, res) => {
    if (closed) { res.writeHead(503).end(); return; }
    if (req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401).end(); return; }
    if (req.url !== '/mcp' || req.headers.origin) { res.writeHead(403).end(); return; }
    // Stateless MCP: one SDK server/transport per HTTP request, with execution
    // waits owned by the outer session rather than by a model-facing SDK agent.
    const mcp = new Server({ name: 'hermes', version: '1.0.0' }, { capabilities: { tools: {}, resources: {} } });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    connections.add(mcp);
    res.once('close', () => { connections.delete(mcp); void mcp.close(); });
    mcp.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: [...aliases].map(([name, fn]) => ({ name, description: fn.description || fn.name,
        inputSchema: { type: 'object' as const, ...fn.parameters } })),
    }));
    mcp.setRequestHandler(ListResourcesRequestSchema, async request => {
      const result = resources.list(request.params?.cursor);
      options.onActivity?.(); options.onResource?.('list');
      return result;
    });
    mcp.setRequestHandler(ListResourceTemplatesRequestSchema, async () => ({ resourceTemplates: [] }));
    mcp.setRequestHandler(ReadResourceRequestSchema, async request => {
      const result = resources.read(request.params.uri);
      options.onActivity?.(); options.onResource?.('read');
      return result;
    });
    mcp.setRequestHandler(CallToolRequestSchema, async request => {
      const fn = aliases.get(request.params.name);
      if (!fn || closed) return { isError: true, content: [{ type: 'text', text: 'Tool not available in this Hermes session' }] };
      const args = request.params.arguments ?? {};
      const id = `call_${randomBytes(12).toString('hex')}`;
      return new Promise<CallToolResult>(resolve => {
        pending.set(id, resolve);
        onCall({ id, type: 'function', function: { name: fn.name, arguments: JSON.stringify(args) } });
      });
    });
    void mcp.connect(transport).then(() => transport.handleRequest(req, res)).catch(() => {
      if (!res.headersSent) res.writeHead(400);
      res.end();
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject); server.listen(0, '127.0.0.1', resolve);
  });
  const port = (server.address() as AddressInfo).port;
  let closing: Promise<void> | undefined;
  return {
    prepareInput: (input: QoderAgentLaunchInput): QoderAgentLaunchInput => ({ ...input,
      prompt: prepareHermesMcpPrompt(input.prompt, resources),
      systemPromptAppend: input.systemPromptAppend + '\n工具参数不确定时，用 read_resource 读取本轮工具 schema 索引：' + schemaIndex,
      mcpConfig: { ...input.mcpConfig, hermesResourcePrefix: resources.prefix },
    }),
    plan: () => { throw new Error('Antigravity 工具请求必须通过 MCP 到达'); },
    deliver: (id: string, content: unknown) => {
      const resolve = pending.get(id);
      if (!resolve || closed) throw new Error('Antigravity 工具结果没有对应的待处理调用');
      pending.delete(id);
      const text = typeof content === 'string' ? content : JSON.stringify(content ?? null);
      resolve({ content: [{ type: 'text', text: resources.present(`tool result ${id}`, text) }] });
    },
    config: { mcpServers: { hermes: { type: 'http', url: `http://127.0.0.1:${port}/mcp`,
      headers: { Authorization: `Bearer ${token}` }, defer_loading: false,
      includeTools: [...aliases.keys()], alwaysAllow: [...aliases.keys()] } } },
    close: () => closing ??= (async () => {
      closed = true;
      for (const resolve of pending.values()) resolve({ isError: true, content: [{ type: 'text', text: 'Hermes session cancelled' }] });
      pending.clear();
      resources.clear();
      await Promise.all([...connections].map(mcp => mcp.close()));
      await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); });
    })(),
  };
};
