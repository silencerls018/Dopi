import { describe, expect, it } from 'vitest';
import { WorkBuddyDecisionReader, workBuddyTaskContext } from './decisionProtocol';
import { selectChatTools, toolAlias } from '../qoderAgent/toolBridge';
import { modelToolPrompt, modelToolSchema, parseModelToolOutput } from '../qoderAgent/modelToolProtocol';

const tools = ['terminal', 'write_file', 'skill_view', 'skills_list', 'memory', 'tool_search', 'tool_call', 'blender_' + 'x'.repeat(54)]
  .map(name => ({ type: 'function' as const, function: { name, parameters: { type: 'object' } } }));
const selection = selectChatTools(tools, 'auto');
const event = (value: Record<string, unknown>) => ({ type: 'stream_event', event: { index: 2, ...value } });

describe('WorkBuddy model-only proposal reader', () => {
  it('preserves current task/result identities separately from unrelated historical work', () => {
    const current = [{ role: 'user', content: '新任务' },
      { role: 'assistant', content: '', tool_calls: [{ id: 'call_actual', function: { name: 'write_file', arguments: '{"path":"actual"}' } }] },
      { role: 'tool', tool_call_id: 'call_actual', content: '{"verified":true}' }];
    const context = workBuddyTaskContext([{ role: 'user', content: '旧任务' }, { role: 'tool', content: '旧回执' }, ...current]);
    expect(context).toContain(JSON.stringify(current));
    expect(context).not.toContain('旧任务');
    expect(context).not.toContain('旧回执');
    expect(workBuddyTaskContext([])).toBe('');
  });
  it.each(tools.map(tool => tool.function.name))('captures %s before the CLI can reject or execute the short name', name => {
    const reader = new WorkBuddyDecisionReader(selection);
    expect(reader.read(event({ type: 'content_block_start', content_block: { type: 'tool_use', name, input: {} } }))).toBeUndefined();
    const args = JSON.stringify({ text: '中文 "quoted"\n' + 'x'.repeat(10000), array: [1, 2] });
    for (let i = 0; i < args.length; i += 17) reader.read(event({ type: 'content_block_delta', delta: { type: 'input_json_delta', partial_json: args.slice(i, i + 17) } }));
    const output = reader.read(event({ type: 'content_block_stop' }));
    expect(output?.calls[0].function).toEqual({ name, arguments: args });
    expect(reader.read(event({ type: 'content_block_stop' }))).toBeUndefined();
  });
  it('maps old MCP facade names using the exact original tool map, including hashed names', () => {
    const name = tools.at(-1)!.function.name, reader = new WorkBuddyDecisionReader(selection);
    reader.read(event({ type: 'content_block_start', content_block: { type: 'tool_use', name: `mcp__hermes__${toolAlias(name)}`, input: { actual: true } } }));
    expect(reader.read(event({ type: 'content_block_stop' }))?.calls[0].function.name).toBe(name);
  });
  it('captures structured decisions, including multiple calls and final replies, without publishing native prose', () => {
    const reader = new WorkBuddyDecisionReader(selection);
    expect(reader.read(event({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'I already did the task' } }))).toBeUndefined();
    const output = reader.read({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'StructuredOutput', input: {
      content: '真实回执后的回答', tool_calls: [{ name: 'skill_view', arguments: { name: 'blender-core' } }, { name: 'tool_search', arguments: { query: 'Blender' } }],
    } }] } });
    expect(output?.calls.map(call => call.function.name)).toEqual(['skill_view', 'tool_search']);
    expect(new WorkBuddyDecisionReader(selection).read({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'StructuredOutput', input: { content: '完成', tool_calls: [] } }] } }))
      .toEqual({ content: '完成', calls: [] });
  });
  it('rejects invalid names, malformed/incomplete arguments and missing required calls without executing them', () => {
    const reader = new WorkBuddyDecisionReader(selection);
    expect(() => reader.read(event({ type: 'content_block_start', content_block: { type: 'tool_use', name: 'Write', input: {} } }))).toThrow('未提供');
    reader.read(event({ type: 'content_block_start', content_block: { type: 'tool_use', name: 'terminal', input: {} } }));
    reader.read(event({ type: 'content_block_delta', delta: { type: 'input_json_delta', partial_json: '{"command":' } }));
    expect(() => reader.read(event({ type: 'content_block_stop' }))).toThrow('有效 JSON');
    expect(() => parseModelToolOutput({ content: '', tool_calls: [{ name: 'terminal', arguments: [] }] }, selection, 'WorkBuddy')).toThrow('JSON 对象');
    expect(() => parseModelToolOutput({ content: '', tool_calls: [] }, selectChatTools(tools, 'required'), 'WorkBuddy')).toThrow('要求的工具');
  });
  it('waits for formatter correction after space-bunny XML arguments and misnamed tool_calls', () => {
    const reader = new WorkBuddyDecisionReader(selection);
    reader.read(event({ type: 'content_block_start', content_block: { type: 'tool_use', name: 'StructuredOutput', input: {} } }));
    reader.read(event({ type: 'content_block_delta', delta: { type: 'input_json_delta', partial_json: '<invoke name="tool_calls"><item>' } }));
    expect(reader.read(event({ type: 'content_block_stop' }))).toBeUndefined();
    expect(reader.validationError?.message).toContain('有效 JSON');
    expect(reader.read({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'StructuredOutput', input: {
      content: '尚未执行的计划', 'invoke name="tool_calls"': { item: [{ name: 'terminal', arguments: { command: 'echo actual' } }] },
    } }] } })).toBeUndefined();
    expect(reader.validationError?.message).toContain('缺少');
    const decision = reader.read({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'StructuredOutput', input: {
      content: '修正后的决策', tool_calls: [{ name: 'terminal', arguments: { command: 'echo actual' } }],
    } }] } });
    expect(decision?.calls[0].function).toEqual({ name: 'terminal', arguments: '{"command":"echo actual"}' });
    expect(decision?.content).toBe('修正后的决策');
    expect(reader.validationError).toBeUndefined();
  });
  it('never releases an invalid formatted proposal while waiting for correction', () => {
    const reader = new WorkBuddyDecisionReader(selection);
    for (const input of [{ content: '计划' }, { content: '', tool_calls: [{ name: 'Write', arguments: {} }] },
      { content: '', tool_calls: [{ name: 'terminal', arguments: [] }] }]) {
      expect(reader.read({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'StructuredOutput', input }] } })).toBeUndefined();
      expect(reader.validationError).toBeInstanceOf(Error);
    }
  });
  it('preserves every tool and original local-reference schema without expanding it on the Windows command line', () => {
    const parameters = { type: 'object', properties: { payload: { $ref: '#/$defs/data' } }, $defs: { data: { type: 'string' } } };
    const selected = selectChatTools([{ type: 'function', function: { name: 'project_update', parameters } }], 'auto');
    expect(modelToolPrompt(selected, 'StructuredOutput')).toContain(JSON.stringify(parameters));
    expect(JSON.stringify(modelToolSchema(selected))).not.toContain('$ref');
    expect(modelToolSchema(selection).properties.tool_calls.items.properties.name.enum).toEqual(tools.map(tool => tool.function.name));
  });
});
