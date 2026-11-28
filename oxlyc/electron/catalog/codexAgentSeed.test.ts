import { describe, expect, it, vi } from 'vitest';
vi.mock('../settings/nativeTextCompatibility', () => ({ isNativeTextBridgeEnabled: () => true }));
import type { CatalogState } from './types';
import { applyBuiltinSeeds } from './seedBuiltins';
import { resolveCatalogTextApi, resolveGeneralApiRuntimeWithCatalog, textApiSelection } from './generalApiRuntime';
describe('Codex text catalog integration', () => {
  const empty: CatalogState = { version: 7, vendors: [], models: [], mappings: [], apiKeysByVendor: {} };
  it('adds a disabled text source separately from the existing image source', () => {
    const { state } = applyBuiltinSeeds(empty, '2026-10-05T00:00:00Z');
    expect(state.vendors.find(vendor => vendor.key === 'codex-agent')).toMatchObject({ enabled: false, authType: 'bearer' });
    expect(state.models.filter(model => model.vendorKey === 'codex-agent')).toMatchObject([{ kind: 'text', modelKey: 'codex-agent' }]);
    expect(state.models.some(model => model.vendorKey === 'codex-local' && model.kind === 'image')).toBe(true);
    expect(textApiSelection(state).choices.find(choice => choice.vendorKey === 'codex-agent')?.available).toBe(false);
    expect(applyBuiltinSeeds(state, '2026-10-05T00:00:00Z').changed).toBe(false);
  });
  it('resolves the general default to the adapter and retains an unavailable explicit default', () => {
    const { state } = applyBuiltinSeeds(empty, '2026-10-05T00:00:00Z');
    state.vendors.find(vendor => vendor.key === 'codex-agent')!.enabled = true;
    state.models.find(model => model.vendorKey === 'codex-agent')!.enabled = true;
    state.apiKeysByVendor['codex-agent'] = { vendorKey: 'codex-agent', apiKey: 'local-only', enc: 'plain', enabled: true, createdAt: '', updatedAt: '' };
    state.defaultTextModel = { vendorKey: 'codex-agent', modelKey: 'codex-agent' };
    expect(resolveCatalogTextApi(state, state.defaultTextModel)).toMatchObject({ provider: 'custom', model: 'codex-agent', baseUrl: 'http://127.0.0.1:49255/v1' });
    expect(resolveGeneralApiRuntimeWithCatalog(() => state)?.model).toBe('codex-agent');
    state.vendors.find(vendor => vendor.key === 'codex-agent')!.enabled = false;
    expect(resolveGeneralApiRuntimeWithCatalog(() => state)).toBeNull();
    expect(state.defaultTextModel).toEqual({ vendorKey: 'codex-agent', modelKey: 'codex-agent' });
  });
});
