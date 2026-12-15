import { describe, expect, it } from 'vitest';
import { nativeToolInstructions, toolAlias, selectChatTools, startToolBridge, type ChatTool, type ChatToolCall } from './toolBridge';

const tools: ChatTool[] = [{ type: 'function', function: { name: 'kanban_create', description: 'Create task',
  parameters: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] } } }];

describe('Hermes request-local MCP facade', () => {
  it('names the actual native MCP tools even when the role/history uses bare or long names', () => {
    const longName = 'blender_' + 'scene'.repeat(11);
    const instructions = nativeToolInstructions([...tools, { type: 'function', function: { name: longName } }]);
    expect(instructions).toContain('kanban_create -> mcp__hermes__kanban_create');
    expect(instructions).toContain(`${longName} -> mcp__hermes__${toolAlias(longName)}`);
    expect(instructions).toContain('参数内部引用的 Hermes 工具名必须保留原始名称');
    expect(nativeToolInstructions([])).toBe('');
  });

  it('keeps separate real receipts for identical calls even when the CLI dispatches them serially', async () => {
    const bridge = await startToolBridge(tools, () => { throw new Error('stream batches own proposals'); },
      { continuous: true, streamProposals: true });
    const config = bridge.config.mcpServers.hermes;
    const calls: ChatToolCall[] = ['first', 'second'].map(id => ({ id, type: 'function',
      function: { name: 'kanban_create', arguments: '{"title":"same"}' } }));
    const invoke = () => fetch(config.url, { method: 'POST', headers: config.headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'kanban_create', arguments: { title: 'same' } } }) })
      .then(response => response.json()) as Promise<{ result: { content: { text: string }[] } }>;
    try {
      expect(bridge.plan(calls)).toHaveLength(2);
      bridge.deliver('first', 'receipt A'); bridge.deliver('second', 'receipt B');
      expect(() => bridge.deliver('first', 'duplicate')).toThrow();
      expect(() => bridge.plan(calls)).toThrow('尚未完成');
      expect((await invoke()).result.content[0].text).toBe('receipt A');
      expect((await invoke()).result.content[0].text).toBe('receipt B');
      expect(bridge.plan([{ ...calls[0], id: 'next-turn' }])).toHaveLength(1);
    } finally { await bridge.close(); }
  });
  it('honors none, required and a named tool; rejects unavailable or duplicate tools', () => {
    expect(selectChatTools(tools, 'none')).toEqual({ tools: [], required: false });
    expect(selectChatTools(tools, 'required').required).toBe(true);
    expect(selectChatTools(tools, { type: 'function', function: { name: 'kanban_create' } }).tools).toHaveLength(1);
    expect(() => selectChatTools(tools, { type: 'function', function: { name: 'terminal' } })).toThrow();
    expect(() => selectChatTools([...tools, ...tools], 'auto')).toThrow();
    expect(() => selectChatTools([], 'required')).toThrow();
  });
  it('mirrors exact schemas, isolates credentials and captures once without claiming execution', async () => {
    const calls: ChatToolCall[] = [];
    let notify!: () => void;
    const captured = new Promise<void>(resolve => { notify = resolve; });
    const bridge = await startToolBridge(tools, call => { calls.push(call); notify(); });
    const other = await startToolBridge([], () => { throw new Error('wrong request'); });
    const config = bridge.config.mcpServers.hermes;
    expect(config.defer_loading).toBe(false);
    const post = (method: string, params: object = {}) => fetch(config.url, { method: 'POST',
      headers: { ...config.headers, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    try {
      const denied = await fetch(config.url, { method: 'POST', headers: other.config.mcpServers.hermes.headers });
      expect(denied.status).toBe(401);
      const init = await (await post('initialize')).json() as { result: { capabilities: unknown } };
      expect(init.result.capabilities).toEqual({ tools: {} });
      const listed = await (await post('tools/list')).json() as { result: { tools: unknown[] } };
      expect(listed.result.tools[0]).toMatchObject({ name: 'kanban_create', inputSchema: tools[0].function.parameters });
      const bad = await (await post('tools/call', { name: 'terminal', arguments: {} })).json() as { error: { code: number } };
      expect(bad.error.code).toBe(-32602);
      expect(calls).toHaveLength(0);
      const pending = post('tools/call', { name: 'kanban_create', arguments: { title: '真实任务参数' } }).catch(() => null);
      await captured;
      expect(calls).toHaveLength(1);
      expect(calls[0].function).toEqual({ name: 'kanban_create', arguments: '{"title":"真实任务参数"}' });
      const duplicate = await (await post('tools/call', { name: 'kanban_create', arguments: {} })).json() as { error?: unknown };
      expect(duplicate.error).toBeDefined();
      expect(calls).toHaveLength(1);
      await bridge.close();
      expect(await pending).toBeNull();
    } finally { await bridge.close(); await other.close(); }
  });
});
