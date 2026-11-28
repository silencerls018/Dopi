import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { QoderQueryFactory } from '../qoderAgent/workerLaunch';
import { createQoderCanvasModelInventory, qoderCanvasModel } from './qoderModelInventory';
const fixture = vi.hoisted(() => ({ route: 'one' }));
vi.mock('../nativeAccountNetwork', () => ({ nativeAccountNetworkKey: () => fixture.route, nativeAccountProxyUrl: () => '', buildNativeAccountEnv: (_p: string, env: NodeJS.ProcessEnv) => env }));
const entry = { hostExe: process.execPath, installDir: '/fixture' };
const model = { value: 'native-model', displayName: 'Native', description: '', isDefault: true, efforts: ['low', 'high'], defaultEffort: 'high' };
beforeEach(() => { fixture.route = 'one'; });
describe('native Qoder catalog', () => {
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
