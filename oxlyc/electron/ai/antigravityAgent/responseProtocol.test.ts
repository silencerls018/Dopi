import { describe, expect, it, vi } from 'vitest';
import { antigravityHttpError, antigravityResponseDecoder, safeAntigravityError } from './responseProtocol';

const selection = { required: false, tools: [{ type: 'function' as const, function: { name: 'read_file' } }] };
const output = { content: '已读取', tool_calls: [{ name: 'read_file', arguments: { path: '中文.txt' } }] };
const result = (extra: object) => ({ event: 'result', result: { status: 'SUCCESS', ...extra } });

describe('Antigravity terminal result contract', () => {
  it('rejects SUCCESS with denied actions, including text emitted before the denial', () => {
    for (const tools of [selection, { required: false, tools: [] }]) {
      const onText = vi.fn(), decode = antigravityResponseDecoder(tools, onText);
      decode({ event: 'step_update', step_update: { step_type: 'agent_response', text_delta: 'not a successful result' } });
      expect(() => decode(result({ response: '', denied_actions: [{ action: 'mcp', display_name: 'CallMcpTool' }] })))
        .toThrow(expect.objectContaining({ code: 'permission_denied', status: 422 }));
      expect(onText).not.toHaveBeenCalled();
    }
  });
  it('accepts the official structured object and both finish event forms', () => {
    const onText = vi.fn(), decode = antigravityResponseDecoder(selection, onText);
    decode({ event: 'step_update', step_update: { step_type: 'finish', state: 'DONE' } });
    decode({ event: 'step_update', step_update: { step_type: 'tool', tool_name: 'finish' } });
    const decision = decode(result({ structured_output: output, response: 'unusable text' }))!;
    expect(JSON.parse(decision.calls[0].function.arguments)).toEqual({ path: '中文.txt' });
    expect(onText).toHaveBeenCalledExactlyOnceWith('已读取');
  });
  it.each([undefined, null, '', '   '])('uses response/deltas only when the structured field is absent or empty (%s)', field => {
    for (const fromResponse of [true, false]) {
      const decode = antigravityResponseDecoder(selection, () => {});
      if (!fromResponse) decode({ event: 'step_update', step_update: { step_type: 'agent_response', text_delta: JSON.stringify(output) } });
      expect(decode(result({ structured_output: field, response: fromResponse ? JSON.stringify(output) : '' }))?.calls).toHaveLength(1);
    }
  });
  it.each([{}, [], 'not-json', { content: '', tool_calls: [{ name: 'read_file', arguments: '{"path":"x"}' }] }])
    ('does not salvage an invalid authoritative value from plausible fallback text', value => {
      const onText = vi.fn(), decode = antigravityResponseDecoder(selection, onText);
      expect(() => decode(result({ structured_output: value, response: JSON.stringify(output) })))
        .toThrow(expect.objectContaining({ code: 'invalid_output', status: 422 }));
      expect(onText).not.toHaveBeenCalled();
    });
  it('reports empty output with metadata, not a misleading JSON parse failure', () => {
    const decode = antigravityResponseDecoder(selection, () => {});
    expect(() => decode(result({ response: '', conversation_id: 'test-conversation' })))
      .toThrow(expect.objectContaining({ code: 'empty_output', message: expect.stringContaining('test-conversation') }));
  });
  it('classifies explicit upstream refusals without returning sensitive upstream details', () => {
    expect(antigravityHttpError(safeAntigravityError('Content was rejected by safety checks token=secret')))
      .toMatchObject({ code: 'content_blocked', status: 422, message: expect.not.stringContaining('secret') });
    expect(antigravityHttpError(safeAntigravityError('quota exceeded'))).toMatchObject({ code: 'rate_limit', status: 429 });
    expect(antigravityHttpError(new Error('upstream unavailable'))).toMatchObject({ status: 502 });
  });
});
