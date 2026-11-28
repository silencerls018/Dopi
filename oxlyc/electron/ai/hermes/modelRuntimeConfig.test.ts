import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { hermesModelProvider, readProfileModelRuntime, writeProfileModelRuntime } from './modelRuntimeConfig';

describe('profile transport migration', () => {
  it('removes a stale BOT picker endpoint when another runtime writer replaces the profile API', () => {
    const config = parse(writeProfileModelRuntime('providers:\n  oxlyc-bot-text:\n    base_url: https://old.example/v1\n    key_env: OPENAI_API_KEY\n  user-owned:\n    base_url: https://keep.example/v1\n', { provider: 'custom', model: 'new-model', baseUrl: 'https://new.example/v1', apiKey: 'new-secret' }));
    expect(config.providers['oxlyc-bot-text']).toBeUndefined();
    expect(config.providers['user-owned'].base_url).toBe('https://keep.example/v1');
  });
  it('uses native DeepSeek only for the official Chat endpoint, preserving model and caller options', () => {
    const runtime = { provider: 'custom', model: 'deepseek-flash', baseUrl: 'https://api.deepseek.com/v1' };
    expect(hermesModelProvider(runtime)).toBe('deepseek');
    const config = parse(writeProfileModelRuntime('model:\n  max_tokens: 12345\nagent:\n  reasoning_effort: high\n', runtime));
    expect(config.model).toMatchObject({ provider: 'deepseek', default: runtime.model, base_url: runtime.baseUrl, max_tokens: 12345 });
    expect(config.agent.reasoning_effort).toBe('high');
    for (const baseUrl of ['https://relay.example/v1', 'https://api.deepseek.com.evil.test/v1', 'http://api.deepseek.com/v1', 'https://api.deepseek.com:8443/v1', 'https://api.deepseek.com/anthropic']) {
      expect(hermesModelProvider({ ...runtime, baseUrl })).toBe('custom');
    }
    expect(hermesModelProvider({ ...runtime, apiType: 'openai-responses' })).toBe('custom:oxlyc-responses');
  });
  it.each(['\n', '\r\n'])('repairs the historical append-provider-then-default layout (%j) and is idempotent', newline => {
    const legacy = ['# retain this', 'model:', '  default: ""', '', '  provider: custom', '  default: old-model', '  base_url: https://old.example/v1', 'agent:', '  max_tokens: 4096', ''].join(newline);
    expect(readProfileModelRuntime(legacy)?.model).toBe('old-model');
    const runtime = { provider: 'custom', model: 'new-model', baseUrl: 'https://new.example/v1' };
    const next = writeProfileModelRuntime(legacy, runtime);
    expect(parse(next).model).toEqual({ provider: 'custom', default: 'new-model', base_url: runtime.baseUrl });
    expect(parse(next).agent.max_tokens).toBe(4096);
    expect(next).toContain('# retain this');
    expect(writeProfileModelRuntime(next, runtime)).toBe(next);
  });

  it('repairs repeated scalar model keys but never swallows unrelated malformed YAML', () => {
    const legacy = 'model:\n  provider: custom\n  default: old\n  provider: anthropic\n  default: new\n';
    expect(readProfileModelRuntime(legacy)).toMatchObject({ provider: 'anthropic', model: 'new' });
    for (const invalid of [legacy + 'agent:\n  secret: do-not-log\n  secret: private\n', 'model:\n  default: {}\n  default: new\n', 'model: [broken']) {
      expect(() => writeProfileModelRuntime(invalid, { provider: 'custom', model: 'x' })).toThrow('未覆盖原配置');
      try { readProfileModelRuntime(invalid); } catch (error) { expect(String(error)).not.toContain('do-not-log'); }
    }
  });
  it('configures a named Responses provider and preserves unrelated YAML', () => {
    const initial = '# user comment\nproviders:\n  other:\n    enabled: true\nagent:\n  reasoning_effort: high\n  max_tokens: 16384\nmodel:\n  temperature: 0.7\nmcp_servers:\n  oxlyc:\n    enabled: true\n';
    const runtime = { provider: 'custom', model: 'gpt-6-astra', baseUrl: 'https://relay.example/v1', apiType: 'openai-responses' as const };
    const text = writeProfileModelRuntime(initial, runtime);
    const config = parse(text);
    expect(config.model).toEqual({ provider: 'custom:oxlyc-responses', default: 'gpt-6-astra', base_url: runtime.baseUrl, api_mode: 'codex_responses' });
    expect(config.providers['oxlyc-responses']).toMatchObject({ transport: 'codex_responses', key_env: 'OXLYC_RESPONSES_API_KEY' });
    expect(config.providers.other.enabled).toBe(true);
    expect(config.agent).toEqual({ reasoning_effort: 'high', max_tokens: 16384 });
    expect(config.mcp_servers.oxlyc.enabled).toBe(true);
    expect(text).toContain('# user comment');
    expect(writeProfileModelRuntime(text, runtime)).toBe(text);
    expect(readProfileModelRuntime(text)?.apiType).toBe('openai-responses');
  });

  it('switches to Codex login and back without stale endpoints or transports', () => {
    const responses = writeProfileModelRuntime('', { provider: 'custom', model: 'gpt-6-astra', baseUrl: 'https://relay.example/v1' });
    const codex = writeProfileModelRuntime(responses, { provider: 'openai-codex', model: 'gpt-6-astra' });
    expect(parse(codex).model).toEqual({ provider: 'openai-codex', default: 'gpt-6-astra' });
    const legacy = writeProfileModelRuntime(codex, { provider: 'custom', model: 'cheap-model', baseUrl: 'https://legacy.example/v1' });
    expect(parse(legacy).model).toEqual({ provider: 'custom', default: 'cheap-model', base_url: 'https://legacy.example/v1' });
    expect(parse(legacy).providers?.['oxlyc-responses']).toBeUndefined();
  });

  it('给回环端点写 providers 条目：Hermes 的主机门控不会把 .env 的 key 发给 127.0.0.1', () => {
    const local = { provider: 'custom', model: 'qoder-agent', baseUrl: 'http://127.0.0.1:49253/v1', apiKey: 'abcdefghijklmnopqrstuvwx1234567890ABCDEFG' };
    const text = writeProfileModelRuntime('', local);
    expect(parse(text).providers['oxlyc-loopback']).toEqual({
      base_url: local.baseUrl, transport: 'chat_completions', api_key: local.apiKey, default_model: 'qoder-agent',
    });
    expect(writeProfileModelRuntime(text, local)).toBe(text);
  });

  it('远程端点绝不内联 key，离开回环端点时删掉旧条目', () => {
    const remote = writeProfileModelRuntime('', { provider: 'custom', model: 'deepseek-flash', baseUrl: 'https://api.deepseek.com/v1', apiKey: 'sk-secret-should-stay-in-dotenv' });
    expect(parse(remote).providers?.['oxlyc-loopback']).toBeUndefined();
    expect(remote).not.toContain('sk-secret-should-stay-in-dotenv');
    const localText = writeProfileModelRuntime('', { provider: 'custom', model: 'qoder-agent', baseUrl: 'http://localhost:49253/v1', apiKey: 'abcdefghijklmnopqrstuvwx1234567890ABCDEFG' });
    expect(parse(localText).providers['oxlyc-loopback']).toBeDefined();
    // 换回远程 / 关掉后端：同一次同步就把条目清干净，不留一把指向本机端口的活钥匙。
    for (const next of [
      { provider: 'custom', model: 'deepseek-flash', baseUrl: 'https://api.deepseek.com/v1' },
      { provider: 'custom', model: 'qoder-agent', baseUrl: 'http://127.0.0.1:49253/v1', apiKey: 'no-key-required' },
      { provider: 'custom', model: 'qoder-agent', baseUrl: 'http://127.0.0.1:49253/v1' },
    ]) {
      expect(parse(writeProfileModelRuntime(localText, next)).providers?.['oxlyc-loopback']).toBeUndefined();
    }
  });
});
