import { expect, it, vi } from 'vitest';
const runtime = vi.hoisted(() => ({
  routes: [{ home: '/shared', profile: 'main' }],
  common: vi.fn(async () => ({ providers: [] })), project: vi.fn(async () => ({ providers: [] })), connected: vi.fn(),
}));
vi.mock('../ai/hermes/runtimeManager', () => ({ hermesRuntimeManager: { startedDesktopRoutes: () => runtime.routes,
  requestProfileDesktopRpc: runtime.common, requestHomeDesktopRpc: runtime.project, readConnectedModelOptions: runtime.connected } }));
vi.mock('../ai/hermes/hermesHome', () => ({ hermesRoot: () => '/shared', hermesActiveProfile: () => 'main' }));
vi.mock('../catalog/catalogStore', () => ({ readCatalog: () => ({ vendors: [{ key: 'a', name: 'A' }], models: [{ vendorKey: 'a', modelKey: 'model', meta: { reasoning: { supported_efforts: ['low'] } } }] }) }));
import { reasoningChoices, globalReasoningChoices } from './globalBotReasoning';

it('lists only declared tiers, preserves future names and explicitly supported off', () => {
  expect(reasoningChoices({ reasoning: true, efforts: ['low', 'adaptive-next', 'low', 'BAD VALUE'], can_disable_reasoning: true }))
    .toEqual({ state: 'available', options: ['default', 'low', 'adaptive-next', 'none'] });
  expect(reasoningChoices({ efforts: ['high', 'none'], can_disable_reasoning: false }).options).toEqual(['default', 'high']);
});
it('does not invent tiers when model.options omits per-model levels', () => {
  expect(reasoningChoices({})).toEqual({ state: 'unknown', options: ['default'] });
  expect(reasoningChoices({ reasoning: true })).toEqual({ state: 'unknown', options: ['default'] });
  expect(reasoningChoices({ reasoning: true, can_disable_reasoning: false }).options).not.toContain('none');
  expect(reasoningChoices({ reasoning: false, efforts: ['high'] })).toEqual({ state: 'unsupported', options: ['default'] });
  expect(reasoningChoices({ reasoningMode: 'model', actualModel: 'model-high', efforts: ['high'] }))
    .toEqual({ state: 'model', options: ['default'], actualModel: 'model-high' });
});
it('reuses the shared transport and preserves project transport ownership during capability reads', async () => {
  await globalReasoningChoices({ vendorKey: 'a', modelKey: 'model' });
  expect(runtime.common).toHaveBeenCalledWith('main', 'model.options', {}, 8_000);
  expect(runtime.project).not.toHaveBeenCalled();
  runtime.routes = [{ home: '/project', profile: 'director' }];
  expect(await globalReasoningChoices({ vendorKey: 'a', modelKey: 'model' })).toMatchObject({ options: ['default', 'low'] });
  expect(runtime.project).toHaveBeenCalledWith('/project', 'director', 'model.options', {}, 8_000);
});
it('lists catalog efforts on cold picker reads and uses live capabilities when a settings socket is connected', async () => {
  runtime.common.mockClear();
  runtime.project.mockClear();
  const ref = { vendorKey: 'a', modelKey: 'model' };
  runtime.connected.mockResolvedValueOnce(undefined);
  expect(await globalReasoningChoices(ref, 'connected-only')).toMatchObject({ options: ['default', 'low'] });
  runtime.connected.mockResolvedValueOnce({ providers: [{ slug: 'a', capabilities: { model: { efforts: ['high'] } } }] });
  expect(await globalReasoningChoices(ref, 'connected-only')).toMatchObject({ options: ['default', 'high'] });
  expect(runtime.common).not.toHaveBeenCalled();
  expect(runtime.project).not.toHaveBeenCalled();
});
