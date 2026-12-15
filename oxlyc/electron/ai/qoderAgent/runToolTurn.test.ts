import { afterEach, describe, expect, it, vi } from 'vitest';
import { runQoderAgentText } from './workerLaunch';
import { runQoderToolTurn } from './runToolTurn';
import type { ToolSelection, startToolBridge } from './toolBridge';
vi.mock('./workerLaunch', () => ({ runQoderAgentText: vi.fn() }));
afterEach(() => vi.resetAllMocks());
const entry = { hostExe: '/qoder', installDir: '/' };
const selection: ToolSelection = { required: true, tools: [{ type: 'function', function: { name: 'kanban_create' } }] };

describe('Qoder tool turn lifecycle', () => {
  it('ends at a native proposal, emits no invented tool result and releases the MCP server', async () => {
    let bridgeUrl!: string;
    vi.mocked(runQoderAgentText).mockImplementation(async (_entry, input, onFrame) => {
      const config = (input.mcpConfig as Awaited<ReturnType<typeof startToolBridge>>['config']).mcpServers.hermes;
      bridgeUrl = config.url;
      const aborted = new Promise<void>(resolve => input.signal!.addEventListener('abort', () => resolve(), { once: true }));
      onFrame({ type: 'text', text: '创建中' });
      const pending = fetch(config.url, { method: 'POST', headers: config.headers,
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'kanban_create', arguments: { title: '任务' } } }) }).catch(() => null);
      void pending;
      await aborted;
      throw new Error('已取消');
    });
    const text: string[] = [];
    const call = await runQoderToolTurn(entry, '创建任务', '', t => text.push(t), new AbortController().signal, 1000, selection);
    expect(call?.function).toEqual({ name: 'kanban_create', arguments: '{"title":"任务"}' });
    expect(text).toEqual(['创建中']);
    await expect(fetch(bridgeUrl)).rejects.toThrow();
  });
  it('does not interpret textual tool tags as a real call', async () => {
    vi.mocked(runQoderAgentText).mockImplementation(async (_e, _i, onFrame) => {
      onFrame({ type: 'text', text: '<tool_call>kanban_create({})</tool_call>' });
    });
    await expect(runQoderToolTurn(entry, '创建任务', '', () => {}, new AbortController().signal, 1000, selection))
      .rejects.toThrow('未返回要求的工具调用');
  });
  it('preserves upstream errors and does not spawn after client cancellation', async () => {
    vi.mocked(runQoderAgentText).mockRejectedValue(new Error('upstream unavailable'));
    await expect(runQoderToolTurn(entry, 'x', '', () => {}, new AbortController().signal, 1000, selection))
      .rejects.toThrow('upstream unavailable');
    vi.mocked(runQoderAgentText).mockClear();
    const abort = new AbortController(); abort.abort();
    await expect(runQoderToolTurn(entry, 'x', '', () => {}, abort.signal, 1000, selection)).rejects.toThrow('已取消');
    expect(runQoderAgentText).not.toHaveBeenCalled();
  });
});
