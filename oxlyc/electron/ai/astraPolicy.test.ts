import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateText } from 'ai';
import { astraEffort, astraRequestBody, modelProviderKind } from './astraPolicy';
import { buildAiSdkModel } from './buildAiSdkModel';

afterEach(() => vi.unstubAllGlobals());

describe('Astra migration contract', () => {
  it('uses Responses on the actual SDK wire and strips incompatible sampling fields', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      id: 'resp_test', created_at: 1, model: 'gpt-6-astra', status: 'completed', incomplete_details: null,
      output: [{ id: 'msg_test', type: 'message', role: 'assistant', status: 'completed',
        content: [{ type: 'output_text', text: 'receipt received', annotations: [] }] }],
      usage: { input_tokens: 4, output_tokens: 3, total_tokens: 7 },
    }), { headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    const result = await generateText({
      model: buildAiSdkModel({ kind: 'openai-compatible', baseURL: 'https://relay.example/v1', apiKey: 'test', modelId: 'gpt-6-astra' }),
      prompt: 'Check receipt', temperature: 0.7, maxTokens: 1024, maxRetries: 0,
    });
    expect(result.text).toBe('receipt received');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://relay.example/v1/responses');
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({ model: 'gpt-6-astra', reasoning: { effort: 'low' }, store: false, max_output_tokens: 1024 });
    expect(body.temperature).toBeUndefined();
    expect(body.messages).toBeUndefined();
  });

  it('preserves replay items and valid effort while translating old parameters immutably', () => {
    const input = [{ type: 'reasoning', id: 'r1', encrypted_content: 'opaque' },
      { type: 'message', role: 'assistant', phase: 'commentary', content: [] },
      { type: 'function_call_output', call_id: 'call1', output: 'receipt' }];
    const original = { input, reasoning: { effort: 'high' }, temperature: 0.7, top_p: 1,
      top_logprobs: 2, logprobs: true, prompt_cache_retention: '24h',
      include: ['message.output_text.logprobs', 'reasoning.encrypted_content'] };
    const body = astraRequestBody(original);
    expect(body.input).toEqual(input);
    expect(body.reasoning).toEqual({ effort: 'high' });
    expect(body.include).toEqual(['reasoning.encrypted_content']);
    expect(body.prompt_cache_options).toEqual({ ttl: '30m' });
    for (const key of ['temperature', 'top_p', 'top_logprobs', 'logprobs', 'prompt_cache_retention']) expect(body).not.toHaveProperty(key);
    expect(original.temperature).toBe(0.7);
    expect(astraEffort('ultra')).toBe('max');
    expect(astraEffort('minimal')).toBe('low');
    expect(() => astraEffort('invalid')).toThrow();
    expect(modelProviderKind('anthropic', 'claude')).toBe('anthropic');
    expect(() => modelProviderKind('anthropic', 'gpt-6-astra')).toThrow();
  });
});
