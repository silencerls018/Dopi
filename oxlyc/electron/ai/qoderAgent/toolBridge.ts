import http from 'node:http';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { argumentIdentity, stable } from './conversationIdentity';

export type ChatTool = { type: 'function'; function: {
  name: string; description?: string; parameters?: Record<string, unknown>;
} };
export type ChatToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } };
export type ToolSelection = { tools: ChatTool[]; required: boolean };
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

export function selectChatTools(raw: unknown, choice: unknown): ToolSelection {
  if (raw !== undefined && !Array.isArray(raw)) throw new Error('tools 必须是数组');
  const tools: ChatTool[] = [];
  const names = new Set<string>();
  for (const item of (raw ?? []) as unknown[]) {
    if (!object(item) || item.type !== 'function' || !object(item.function)) throw new Error('仅支持 function 工具');
    const fn = item.function;
    if (typeof fn.name !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(fn.name) || names.has(fn.name)) {
      throw new Error('工具名无效或重复');
    }
    if (fn.parameters !== undefined && !object(fn.parameters)) throw new Error('工具 parameters 必须是 JSON Schema 对象');
    names.add(fn.name);
    tools.push({ type: 'function', function: { name: fn.name,
      description: typeof fn.description === 'string' ? fn.description : '',
      parameters: fn.parameters as Record<string, unknown> | undefined } });
  }
  if (choice === 'none') return { tools: [], required: false };
  if (choice === undefined || choice === 'auto') return { tools, required: false };
  if (choice === 'required' && tools.length) return { tools, required: true };
  if (object(choice) && choice.type === 'function' && object(choice.function)) {
    const name = choice.function.name;
    const selected = tools.filter(tool => tool.function.name === name);
    if (selected.length) return { tools: selected, required: true };
  }
  throw new Error('tool_choice 无效或指定的工具不存在');
}

/** Request-local MCP facade: only capture a proposal. Hermes executes it later.
 * Never return a fake tool result or let the inner agent continue after capture. */
export function toolAlias(name: string): string {
  // Keep names meaningful and stable when Hermes reorders/expands its tool list.
  return name.length <= 50 ? name : `${name.slice(0, 37)}_${crypto.createHash('sha256').update(name).digest('hex').slice(0, 12)}`;
}

export function nativeToolInstructions(tools: ChatTool[]): string {
  if (!tools.length) return '';
  return '\n\n本次工具调用的真实名称如下。角色说明和历史消息中的短名称只是说明，'
    + '实际调用必须使用右侧完整名称；不要调用左侧短名称，也不要重新寻找同名内置工具。'
    + '参数保持原工具的 JSON Schema。所有这些工具均由 Hermes 执行并返回真实结果。\n'
    + '名称映射只适用于顶层 MCP 调用。tool_call 的 calls 等参数内部引用的 Hermes 工具名必须保留原始名称，不添加 mcp__hermes__ 前缀。'
    + '已直接提供的工具应直接调用，不要再包进 tool_call；tool_call 只用于 Hermes 工具搜索返回的延迟加载工具。\n'
    + tools.map(tool => `${tool.function.name} -> mcp__hermes__${toolAlias(tool.function.name)}`).join('\n');
}

export async function startToolBridge(tools: ChatTool[], onCall: (call: ChatToolCall) => void,
  options: { continuous?: boolean; streamProposals?: boolean; onActivity?: () => void } = {}) {
  const token = crypto.randomBytes(32).toString('hex');
  // Short aliases avoid MCP prefixes exceeding the model's tool-name limit.
  const aliases = new Map(tools.map(tool => [toolAlias(tool.function.name), tool.function]));
  let captured = false;
  const pending = new Map<string, (result: unknown) => void>();
  type Planned = { call: ChatToolCall; requested: boolean; receipt?: { content: unknown } };
  let planned: Planned[] = [];
  const early: Array<{ call: ChatToolCall; send: (result: unknown) => void }> = [];
  const identity = (call: ChatToolCall) => stable([call.function.name, argumentIdentity(call.function.arguments)]);
  const result = (content: unknown) => ({ content: [{ type: 'text', text: typeof content === 'string' ? content : JSON.stringify(content ?? null) }] });
  const server = http.createServer((req, res) => {
    void (async () => {
      if (req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401).end(); return; }
      if (req.method !== 'POST') { res.writeHead(405).end(); return; }
      let body = '';
      for await (const chunk of req) {
        body += chunk.toString();
        if (Buffer.byteLength(body) > 8 * 1024 * 1024) { res.writeHead(413).end(); return; }
      }
      const message = JSON.parse(body);
      const send = (result: unknown) => res.writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }));
      const error = (code: number, text: string) => res.writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ jsonrpc: '2.0', id: message.id, error: { code, message: text } }));
      if (message.id === undefined) { res.writeHead(202).end(); return; }
      switch (message.method) {
        case 'initialize':
          send({ protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'hermes', version: '1.0.0' } }); break;
        case 'ping': send({}); break;
        case 'tools/list':
          send({ tools: [...aliases].map(([name, fn]) => ({ name,
            description: `${fn.name}: ${fn.description || ''}`,
            inputSchema: fn.parameters ?? { type: 'object', properties: {} } })) }); break;
        case 'tools/call': {
          const fn = aliases.get(message.params?.name);
          const args = message.params?.arguments ?? {};
          if (!fn || !object(args)) { error(-32602, 'Unknown tool or invalid arguments'); break; }
          if (captured && !options.continuous) { error(-32600, 'One tool proposal per completion'); break; }
          captured = true;
          const call: ChatToolCall = { id: `call_${crypto.randomBytes(12).toString('hex')}`, type: 'function',
            function: { name: fn.name, arguments: JSON.stringify(args) } };
          if (options.streamProposals) {
            const match = planned.find(item => !item.requested && identity(item.call) === identity(call));
            if (match) {
              match.requested = true;
              if (match.receipt) { send(result(match.receipt.content)); match.receipt.content = undefined; }
              else pending.set(match.call.id, send);
            } else early.push({ call, send });
          } else {
            pending.set(call.id, send);
            onCall(call);
          }
          // Wait for Hermes' real result. This facade never executes a tool.
          break;
        }
        default: error(-32601, 'Method not found');
      }
    })().catch(() => { if (!res.headersSent) res.writeHead(400); res.end(); });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = (server.address() as AddressInfo).port;
  return {
    // The model message, not native MCP scheduling, defines the complete batch.
    // A CLI may dispatch calls serially. Keep Hermes receipts for requests that
    // only reach the facade after earlier results unblock that scheduler.
    plan: (calls: ChatToolCall[]) => {
      if (!options.streamProposals || planned.some(item => !item.requested || !item.receipt)) throw new Error('Qoder 工具批次尚未完成');
      planned = calls.map(call => ({ call, requested: false }));
      for (const request of early.splice(0)) {
        const match = planned.find(item => !item.requested && identity(item.call) === identity(request.call));
        if (!match) throw new Error('Qoder MCP 调用与模型工具批次不匹配');
        match.requested = true;
        pending.set(match.call.id, request.send);
      }
      return calls;
    },
    deliver: (id: string, content: unknown) => {
      const send = pending.get(id);
      if (options.streamProposals) {
        const item = planned.find(item => item.call.id === id);
        if (!item || item.receipt) throw new Error('Qoder 工具结果没有对应的待处理调用');
        item.receipt = { content: send ? undefined : content };
      } else if (!send) throw new Error('Qoder 工具结果没有对应的待处理调用');
      pending.delete(id);
      send?.(result(content));
    },
    config: { mcpServers: { hermes: { type: 'http', url: `http://127.0.0.1:${port}/mcp`,
      // WorkBuddy defers MCP tools by default. Its native ToolSearch is disabled
      // here, so expose the caller's complete tool list immediately instead.
      defer_loading: false,
      headers: { Authorization: `Bearer ${token}` }, includeTools: [...aliases.keys()],
      alwaysAllow: [...aliases.keys()] } } },
    close: () => new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); }),
  };
}
