import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { QoderQueryFactory } from '../qoderAgent/workerLaunch';
import { createQoderCanvasModelInventory, qoderCanvasModel } from './qoderModelInventory';
const fixture = vi.hoisted(() => ({ route: 'one' }));
vi.mock('../nativeAccountNetwork', () => ({ nativeAccountNetworkKey: () => fixture.route, nativeAccountProxyUrl: () => '', buildNativeAccountEnv: (_p: string, env: NodeJS.ProcessEnv) => env }));
const entry = { hostExe: process.execPath, installDir: '/fixture' };
const model = { value: 'native-model', displayName: 'Native', description: '', isDefault: true, efforts: ['low', 'high'], defaultEffort: 'high' };
beforeEach(() => { fixture.route = 'one'; });
describe('native Qoder catalog', () => {
  it('keeps a public name out of model and message data and expires it with its login', async () => {
    const initializationResult = vi.fn().mockResolvedValueOnce({ account: { name: '山海', userId: 'private', organization: 'private' } })
      .mockResolvedValueOnce({ account: { name: 'internalID', userId: 'internalID', email: 'painter@studio.com' } })
      .mockResolvedValueOnce({ account: { userId: 'private', email: 'internalID' } })
    const createQuery = (() => ({ initializationResult, getAvailableModels: async () => [model], close: async () => {} })) as unknown as QoderQueryFactory
    const inventory = createQoderCanvasModelInventory({ resolveEntry: () => entry, createQuery })
    expect(inventory.currentLabel()).toBeUndefined()
    const result = await inventory(true)
    expect(inventory.currentLabel()).toBe('山海')
    expect(JSON.stringify(result)).not.toMatch(/山海|private/)
    fixture.route = 'new'
    expect(inventory.currentLabel()).toBeUndefined()
    await inventory(false)
    expect(inventory.currentLabel()).toBe('pa***er@s***.com')
    const next = inventory(true)
    expect(inventory.currentLabel()).toBeUndefined()
    await next
    expect(inventory.currentLabel()).toBeUndefined()
  })
  it('preserves explicit signed-out status without passing SDK diagnostics through', async () => {
    const create = vi.fn(() => { throw new Error('authentication required: private'); });
    const inventory = createQoderCanvasModelInventory({ resolveEntry: () => entry, createQuery: create });
    const result = await inventory(true);
    expect(result.message).toContain('尚未登录');
    expect(result.message).not.toContain('private');
  });
  it('reads model-specific context tiers and their declared default without inventing tiers', () => {
    expect(qoderCanvasModel({ ...model, context_config: { extended: { token_count: 1_000_000 }, standard: { token_count: 512_000, is_default: true } } }).contextWindow)
      .toEqual({ options: [512_000, 1_000_000], defaultTokens: 512_000 });
    expect(qoderCanvasModel(model)).not.toHaveProperty('contextWindow');
  });
  it('uses per-model efforts, including explicit disable capability, without guessing unknown tiers', () => {
    expect(qoderCanvasModel(model)).toMatchObject({ reasoningEfforts: ['low', 'high'], defaultReasoningEffort: 'high' });
    expect(qoderCanvasModel({ ...model, efforts: undefined })).not.toHaveProperty('reasoningEfforts');
    expect(qoderCanvasModel({ ...model, supportsDisabled: true }).reasoningEfforts).toEqual(['none', 'low', 'high']);
    expect(qoderCanvasModel({ ...model, efforts: [], thinking_config: { enabled: { efforts: { high: {} } } } }).reasoningEfforts).toEqual(['high']);
  });
  it('shares login, models and capabilities in one no-inference query; refresh and network changes invalidate', async () => {
    const close = vi.fn(async () => {}), getAvailableModels = vi.fn(async () => [model, { ...model, value: 'disabled', isEnabled: false }]);
    const create = vi.fn(() => ({ initializationResult: async () => ({ models: [model] }), getAvailableModels, close }));
    const inventory = createQoderCanvasModelInventory({ resolveEntry: () => entry, createQuery: create as unknown as QoderQueryFactory });
    const [a, b] = await Promise.all([inventory(false), inventory(false)]);
    expect(a).toEqual(b); expect(a.models).toHaveLength(1); expect(create).toHaveBeenCalledOnce();
    expect(create.mock.calls[0]).toBeDefined();
    await inventory(false); expect(create).toHaveBeenCalledOnce();
    await inventory(true); expect(create).toHaveBeenCalledTimes(2);
    fixture.route = 'two'; await inventory(false); expect(create).toHaveBeenCalledTimes(3);
    expect(getAvailableModels).toHaveBeenCalledWith({ fetchStrategy: 'live' }); expect(close).toHaveBeenCalledTimes(3);
  });
  it('keeps verified identity when all models are disabled and refreshes rather than caching the empty catalog', async () => {
    const getAvailableModels = vi.fn().mockResolvedValueOnce([{ ...model, isEnabled: false }]).mockResolvedValueOnce([model])
    const createQuery = (() => ({ initializationResult: async () => ({ account: { userId: 'private', name: '云杉' } }),
      getAvailableModels, close: async () => {} })) as unknown as QoderQueryFactory
    const inventory = createQoderCanvasModelInventory({ resolveEntry: () => entry, createQuery })
    const empty = await inventory(true)
    expect(empty).toMatchObject({ installed: true, loggedIn: true, models: [], message: expect.stringContaining('暂无可用模型') })
    expect(inventory.currentLabel()).toBe('云杉')
    expect(JSON.stringify(empty)).not.toMatch(/云杉|private/)
    expect((await inventory(false)).models).toHaveLength(1)
    expect(getAvailableModels).toHaveBeenCalledTimes(2)
  })
  it('distinguishes CLI authentication, protocol mismatch and network failures without leaking diagnostics', async () => {
    for (const [exitCode, message] of [[41, '尚未登录'], [42, '不兼容'], [1, '网络']] as const) {
      const createQuery = () => { throw Object.assign(new Error('private'), { exitCode }) }
      const result = await createQoderCanvasModelInventory({ resolveEntry: () => entry, createQuery })(true)
      expect(result.message).toContain(message)
      expect(result.message).not.toContain('private')
    }
  })
  it('reads public context window fields on modern CLI models', () => {
    expect(qoderCanvasModel({ ...model, availableContextWindows: [200000, 1000000], defaultContextWindow: 200000 }).contextWindow)
      .toEqual({ options: [200000, 1000000], defaultTokens: 200000 })
  })
  it('reports missing login/catalog without retaining older availability', async () => {
    const close = vi.fn(async () => {}), getAvailableModels = vi.fn().mockResolvedValueOnce([model]).mockRejectedValue(new Error('private upstream diagnostics'));
    const createQuery = (() => ({ initializationResult: async () => ({}), getAvailableModels, close })) as unknown as QoderQueryFactory;
    const inventory = createQoderCanvasModelInventory({ resolveEntry: () => entry, createQuery });
    expect((await inventory(false)).loggedIn).toBe(true);
    const failed = await inventory(true); expect(failed.loggedIn).toBe(false); expect(failed.models).toEqual([]);
    expect(failed.message).not.toContain('private'); expect(close).toHaveBeenCalledTimes(2);
    expect((await createQoderCanvasModelInventory({ resolveEntry: () => null })(false)).installed).toBe(false);
  });
});
