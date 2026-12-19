import { describe, expect, it } from 'vitest';
import { antigravityToolPrompt, antigravityToolSchema, parseAntigravityToolOutput } from './toolProtocol';
import { selectChatTools } from '../qoderAgent/toolBridge';

const tools = ['terminal', 'write_file', 'kanban_create', 'memory', 'blender_get_objects_summary'].map(name => ({
  type: 'function' as const, function: { name, parameters: { type: 'object', properties: { value: { type: 'string' } } } },
}));

describe('Antigravity ordinary BOT function-call contract', () => {
  it('requires a selected tool and keeps Antigravity errors separate from other providers', () => {
    const required = selectChatTools(tools, 'required');
    const optional = selectChatTools(tools, 'auto');
    expect(antigravityToolSchema(required).properties.tool_calls.minItems).toBe(1);
    expect(antigravityToolSchema(optional).properties.tool_calls.minItems).toBe(0);
    const answer = JSON.stringify({ content: '完成', tool_calls: [] });
    expect(parseAntigravityToolOutput(answer, optional)).toEqual({ content: '完成', calls: [] });
    expect(() => parseAntigravityToolOutput(answer, required)).toThrow(/^Antigravity .*工具调用/);
    expect(antigravityToolPrompt(required)).toContain('agy');
  });
  it('preserves every supplied toolset and named selection without a Blender-specific filter', () => {
    const all = selectChatTools(tools, 'auto');
    const schema = antigravityToolSchema(all);
    expect(schema.properties.tool_calls.items.properties.name.enum).toEqual(tools.map(t => t.function.name));
    const named = selectChatTools(tools, { type: 'function', function: { name: 'write_file' } });
    expect(parseAntigravityToolOutput({ content: '', tool_calls: [{ name: 'write_file', arguments: { value: '真实参数' } }] }, named).calls[0].function.arguments)
      .toBe('{"value":"真实参数"}');
    expect(() => parseAntigravityToolOutput({ content: '', tool_calls: [{ name: 'terminal', arguments: {} }] }, named)).toThrow('未提供');
  });
  it('keeps parameter schemas with local references intact in the tool definition', () => {
    const parameters = { type: 'object', properties: { payload: { $ref: '#/$defs/payload' } },
      $defs: { payload: { type: 'object', properties: { values: { type: 'array', items: { type: 'number' } } } } } };
    const selection = selectChatTools([{ type: 'function', function: { name: 'project_update', parameters } }], 'auto');
    expect(antigravityToolPrompt(selection)).toContain(JSON.stringify(parameters));
    expect(JSON.stringify(antigravityToolSchema(selection))).not.toContain('$ref');
    const output = { content: '', tool_calls: [{ name: 'project_update', arguments: { payload: { values: [1, 2] } } }] };
    expect(JSON.parse(parseAntigravityToolOutput(output, selection).calls[0].function.arguments)).toEqual(output.tool_calls[0].arguments);
  });
  it('rejects malformed arguments and never turns free prose into an executable tool', () => {
    const selection = selectChatTools(tools, 'auto');
    for (const argumentsValue of [null, [], 'command']) {
      expect(() => parseAntigravityToolOutput({ content: '', tool_calls: [{ name: 'terminal', arguments: argumentsValue }] }, selection)).toThrow('JSON 对象');
    }
    expect(() => parseAntigravityToolOutput('I executed Blender successfully', selection)).toThrow('有效 JSON');
  });
});
