import { describe, expect, it } from 'vitest';
import { HermesMcpResources, prepareHermesMcpPrompt } from './mcpResources';
import { nativeDecisionPrompt } from '../nativeDecisionSessions';

describe('Hermes MCP immutable context and result resources', () => {
  it('round trips large Unicode results through bounded pages without touching files', () => {
    const resources = new HermesMcpResources();
    const original = ('镜头😀\\路径\n"引用"'.repeat(800)) + 'REAL_RECEIPT_AT_END';
    const ref = JSON.parse(resources.present('real result', original));
    let uri = ref.hermes_result_resource, restored = '', pages = 0;
    while (uri) {
      const response = resources.read(uri);
      const value = JSON.parse(response.contents[0].text);
      expect(Buffer.byteLength(value.text)).toBeLessThanOrEqual(1800);
      restored += value.text; uri = value.next_uri; pages++;
    }
    expect(restored).toBe(original);
    expect(pages).toBeGreaterThan(1);
    expect(() => resources.read('file:///C:/private.txt')).toThrow('not available');
    expect(() => new HermesMcpResources().read(ref.hermes_result_resource)).toThrow('not available');
    expect(() => resources.read(ref.hermes_result_resource + '?offset=-1')).toThrow();
    resources.clear();
    expect(() => resources.read(ref.hermes_result_resource)).toThrow();
  });

  it('keeps the latest request before long history and retains every message exactly', () => {
    const resources = new HermesMcpResources();
    const messages = [{ role: 'user', content: 'OLD_TASK_' + 'old text '.repeat(40_000) },
      { role: 'assistant', content: 'OLD_RESULT' }, { role: 'user', content: 'CURRENT_REQUEST_ONLY' }];
    const prompt = prepareHermesMcpPrompt(nativeDecisionPrompt(messages, ''), resources);
    expect(Buffer.byteLength(prompt)).toBeLessThan(24_000);
    expect(prompt.indexOf('CURRENT_REQUEST_ONLY')).toBeLessThan(prompt.indexOf('OLD_RESULT'));
    const data = JSON.parse(prompt.slice(prompt.indexOf('\n') + 1));
    const old = data.recent_history[0];
    let restored = '', uri = old.uri;
    while (uri) { const page = JSON.parse(resources.read(uri).contents[0].text); restored += page.text; uri = page.next_uri; }
    expect(JSON.parse(restored)).toEqual(messages[0]);
    expect(data.current_turn[0].message).toEqual(messages[2]);
  });
});
