import { describe, expect, it, vi } from 'vitest';
import { resolveNativeCanvasThreadConfig } from './config';

describe('native canvas per-thread extension isolation', () => {
  it('disables each effective MCP and plugin without forwarding credentials or changing source settings', async () => {
    const original = { config: { mcp_servers: {
      touchdesigner: { command: 'node', args: ['bridge.js'], env: { ACCESS_TOKEN: 'fixture-private-value' } },
      node_repl: { enabled: true, startup_timeout_sec: 120 },
      previously_disabled: { enabled: false },
    }, plugins: { 'documents@runtime': { enabled: true }, 'plugin.with.dots@runtime': { enabled: true } },
    model_reasoning_effort: 'ultra', model: 'user-model' } };
    const before = JSON.stringify(original), request = vi.fn(async () => original);
    const result = await resolveNativeCanvasThreadConfig({ request }, 'C:/isolated/workspace');
    expect(request).toHaveBeenCalledExactlyOnceWith('config/read', { includeLayers: false, cwd: 'C:/isolated/workspace' });
    expect(result).toEqual({ mcp_servers: { touchdesigner: { enabled: false }, node_repl: { enabled: false }, previously_disabled: { enabled: false } },
      plugins: { 'documents@runtime': { enabled: false }, 'plugin.with.dots@runtime': { enabled: false } } });
    expect(JSON.stringify(result)).not.toContain('fixture-private-value');
    expect(result).not.toHaveProperty('model');
    expect(result).not.toHaveProperty('model_reasoning_effort');
    expect(JSON.stringify(original)).toBe(before);
  });

  it('preserves unusual configuration keys literally instead of treating them as override paths', async () => {
    const config = { mcp_servers: Object.fromEntries(['server.with.dots', '__proto__', 'quote"name'].map(name => [name, { enabled: true }])) };
    const result = await resolveNativeCanvasThreadConfig({ request: async () => ({ config }) }, '/isolated');
    expect(Object.keys(result.mcp_servers)).toEqual(['server.with.dots', '__proto__', 'quote"name']);
    expect(Object.prototype.hasOwnProperty.call(result.mcp_servers, '__proto__')).toBe(true);
    expect(Object.getPrototypeOf(result.mcp_servers)).toBe(Object.prototype);
  });

  it('accepts an empty extension configuration without inventing unrelated defaults', async () => {
    expect(await resolveNativeCanvasThreadConfig({ request: async () => ({ config: {} }) }, '/isolated'))
      .toEqual({ mcp_servers: {}, plugins: {} });
  });

  it.each([{ result: {} }, { config: null }, { config: [] }, { config: { mcp_servers: [] } }, { config: { plugins: 'invalid' } }])
    ('fails closed when the native configuration cannot be safely enumerated: %j', async response => {
      await expect(resolveNativeCanvasThreadConfig({ request: async () => response }, '/isolated')).rejects.toThrow();
    });

  it('does not silently proceed when config/read is rejected', async () => {
    await expect(resolveNativeCanvasThreadConfig({ request: async () => { throw new Error('unsupported config/read'); } }, '/isolated'))
      .rejects.toThrow('unsupported config/read');
  });

  it('bounds a stalled metadata request before any thread or inference starts', async () => {
    vi.useFakeTimers();
    try {
      const request = vi.fn(() => new Promise<Record<string, unknown>>(() => undefined));
      const running = resolveNativeCanvasThreadConfig({ request }, '/isolated', 100);
      const checked = expect(running).rejects.toThrow('隔离配置超时');
      await vi.advanceTimersByTimeAsync(100); await checked;
      expect(request).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });
});
