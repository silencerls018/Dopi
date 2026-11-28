import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const compatibility = vi.hoisted(() => ({ enabled: false }));
vi.mock('../settings/nativeTextCompatibility', () => ({ isNativeTextBridgeEnabled: () => compatibility.enabled }));
import { resolveCatalogTextApi, resolveGeneralApiRuntimeWithCatalog, textApiSelection } from './generalApiRuntime';
import type { CatalogState } from './types';
import { CURRENT_CATALOG_VERSION } from './types';
import { LEGACY_NATIVE_TEXT_VENDORS, NativeTextCompatibilityDisabledError } from '../shared/legacyNativeTextBridge';

it('lists explicit-only accounts without choosing them automatically', () => {
  const state = catalog();
  state.models = state.models.slice(0, 1).map(model => ({ ...model, meta: { requiresExplicitSelection: true } }));
  expect(textApiSelection(state).choices[0].available).toBe(true);
  expect(textApiSelection(state).effective).toBeNull();
  expect(resolveGeneralApiRuntimeWithCatalog(() => state)).toBeNull();
  state.defaultTextModel = {vendorKey:state.models[0].vendorKey,modelKey:state.models[0].modelKey};
  expect(resolveGeneralApiRuntimeWithCatalog(() => state)?.model).toBe(state.models[0].modelKey);
});

function catalog(): CatalogState {
  return { version: CURRENT_CATALOG_VERSION, mappings: [],
    vendors: ['a', 'b', 'c'].map(key => ({ key, name: key, enabled: true, baseUrlHint: `https://${key}.example/v1`, authType: 'bearer', providerKind: 'openai-compatible', createdAt: '', updatedAt: '' })),
    models: ['a', 'b', 'c'].map(vendorKey => ({ vendorKey, modelKey: 'same-model', labelZh: vendorKey, kind: 'text', enabled: true, createdAt: '', updatedAt: '' })),
    apiKeysByVendor: Object.fromEntries(['a', 'b', 'c'].map(vendorKey => [vendorKey, { vendorKey, apiKey: `secret-${vendorKey}`, enabled: true, enc: 'plain', createdAt: '', updatedAt: '' }])),
  };
}
afterEach(() => vi.unstubAllEnvs());
beforeEach(() => { compatibility.enabled = false; });
describe('general and linked text API policy', () => {
  it.each(LEGACY_NATIVE_TEXT_VENDORS)('gates %s without deleting its saved selection or falling back', vendorKey => {
    const state = catalog();
    state.vendors.unshift({ ...state.vendors[0], key: vendorKey });
    state.models.unshift({ ...state.models[0], vendorKey });
    state.apiKeysByVendor[vendorKey] = { ...state.apiKeysByVendor.a, vendorKey };
    const ref = { vendorKey, modelKey: 'same-model' };
    expect(textApiSelection(state).choices.some(choice => choice.vendorKey === vendorKey)).toBe(false);
    expect(resolveGeneralApiRuntimeWithCatalog(() => state)?.apiKey).toBe('secret-a');
    state.defaultTextModel = ref;
    const before = JSON.stringify(state);
    vi.stubEnv('OXLYC_ONBOARDING_AGENT_KEY', 'environment-fallback');
    vi.stubEnv('OXLYC_ONBOARDING_AGENT_BASE_URL', 'https://fallback.invalid');
    vi.stubEnv('OXLYC_ONBOARDING_AGENT_MODEL', 'fallback-model');
    expect(() => resolveCatalogTextApi(state, ref)).toThrow(NativeTextCompatibilityDisabledError);
    expect(() => resolveGeneralApiRuntimeWithCatalog(() => state)).toThrow('兼容模式当前已关闭');
    expect(() => resolveGeneralApiRuntimeWithCatalog(() => state, ref)).toThrow('兼容模式当前已关闭');
    expect(textApiSelection(state)).toMatchObject({ selected: ref, effective: null });
    expect(textApiSelection(state).choices.find(choice => choice.vendorKey === vendorKey)).toMatchObject({ available: false, reason: 'compatibility-disabled' });
    expect(JSON.stringify(state)).toBe(before);
    compatibility.enabled = true;
    expect(textApiSelection(state).choices.find(choice => choice.vendorKey === vendorKey)?.available).toBe(true);
    expect(resolveGeneralApiRuntimeWithCatalog(() => state)?.apiKey).toBe('secret-a');
    expect(resolveCatalogTextApi(state, ref)?.apiKey).toBe('secret-a');
    expect(JSON.stringify(state)).toBe(before);
    compatibility.enabled = false;
    state.models.shift(); state.vendors.shift();
    expect(textApiSelection(state).choices.find(choice => choice.vendorKey === vendorKey)).toMatchObject({ ...ref, available: false, reason: 'compatibility-disabled' });
    expect(() => resolveCatalogTextApi(state, ref)).toThrow('兼容模式当前已关闭');
  });
  it('retains the first usable legacy model before migration', () => {
    const state = catalog(); state.models[0].enabled = false;
    expect(resolveGeneralApiRuntimeWithCatalog(() => state)?.apiKey).toBe('secret-b');
  });
  it('pins by vendor AND model, ignores ordering, and permits an explicit per-request selection', () => {
    const state = catalog(); state.defaultTextModel = { vendorKey: 'b', modelKey: 'same-model' };
    state.models.reverse();
    expect(resolveGeneralApiRuntimeWithCatalog(() => state)?.apiKey).toBe('secret-b');
    expect(resolveGeneralApiRuntimeWithCatalog(() => state, { vendorKey: 'c', modelKey: 'same-model' })?.apiKey).toBe('secret-c');
  });
  it.each(['deleted', 'disabled-model', 'disabled-vendor', 'missing-key', 'disabled-key', 'missing-url'])(
    'never switches provider or launcher credentials when the explicit selection is %s', failure => {
      const state = catalog(); const ref = { vendorKey: 'b', modelKey: 'same-model' }; state.defaultTextModel = ref;
      vi.stubEnv('OXLYC_ONBOARDING_AGENT_KEY', 'env-secret'); vi.stubEnv('OXLYC_ONBOARDING_AGENT_BASE_URL', 'https://fallback.example/v1'); vi.stubEnv('OXLYC_ONBOARDING_AGENT_MODEL', 'fallback');
      if (failure === 'deleted') state.models.splice(1, 1);
      if (failure === 'disabled-model') state.models[1].enabled = false;
      if (failure === 'disabled-vendor') state.vendors[1].enabled = false;
      if (failure === 'missing-key') delete state.apiKeysByVendor.b;
      if (failure === 'disabled-key') state.apiKeysByVendor.b.enabled = false;
      if (failure === 'missing-url') state.vendors[1].baseUrlHint = '';
      expect(resolveGeneralApiRuntimeWithCatalog(() => state)).toBeNull();
      expect(resolveGeneralApiRuntimeWithCatalog(() => state, ref)).toBeNull();
      expect(textApiSelection(state).effective).toBeNull();
    });
  it('uses updated catalog credentials and preserves protocol and model aliases', () => {
    const state = catalog(); const ref = { vendorKey: 'b', modelKey: 'same-model' };
    state.vendors[1].providerKind = 'openai-responses'; state.models[1].modelAlias = 'alias';
    state.apiKeysByVendor.b.apiKey = 'rotated';
    expect(resolveCatalogTextApi(state, ref)).toMatchObject({ apiKey: 'rotated', model: 'alias', apiType: 'openai-responses' });
    state.vendors[1].providerKind = 'anthropic';
    expect(resolveCatalogTextApi(state, ref)).toMatchObject({ provider: 'anthropic', baseUrl: 'https://b.example/v1' });
    expect(resolveCatalogTextApi(state, ref)?.apiType).toBeUndefined();
  });
  it('supports local no-auth APIs and excludes non-text models', () => {
    const state = catalog(); state.vendors[0].authType = 'none'; delete state.apiKeysByVendor.a;
    state.models[1].kind = 'image';
    expect(resolveCatalogTextApi(state, { vendorKey: 'a', modelKey: 'same-model' })?.apiKey).toBe('no-key-required');
    expect(resolveCatalogTextApi(state, { vendorKey: 'b', modelKey: 'same-model' })).toBeNull();
    expect(textApiSelection(state).choices).toHaveLength(2);
  });
  it('only exposes safe public metadata', () => {
    const data = textApiSelection(catalog());
    expect(JSON.stringify(data)).not.toMatch(/secret-|apiKey|baseUrl|enc/);
    expect(data.choices).toHaveLength(3);
  });
  it('distinguishes unconfigured seeded connections from keyed, explicitly added and keyless API connections', () => {
    const state = catalog();
    const preset = { ...state.vendors[0], key:'apimart', baseUrlHint:'https://api.apimart.ai' };
    const local = { ...state.vendors[0], key:'my-local-inference', baseUrlHint:'http://localhost:11434/v1', authType:'none' as const };
    const custom = { ...state.vendors[0], key:'custom', baseUrlHint:'https://my.relay/v1' };
    state.vendors = [preset, local, custom];
    state.models = state.vendors.map(vendor => ({ ...state.models[0], vendorKey:vendor.key }));
    state.apiKeysByVendor = {};
    const choices = () => textApiSelection(state).choices.map(({ available, configured }) => [available, configured]);
    expect(choices()).toEqual([[false, false], [true, true], [false, false]]);
    state.apiKeysByVendor.apimart = { apiKey:'stored-secret', enabled:false, enc:'plain', vendorKey:'apimart', createdAt:'', updatedAt:'' };
    expect(choices()[0]).toEqual([false, true]);
    state.apiKeysByVendor.apimart.enabled = true;
    expect(choices()[0]).toEqual([true, true]);
  });
  it('does not silently use environment credentials if the catalog cannot be read', () => {
    expect(() => resolveGeneralApiRuntimeWithCatalog(() => { throw new Error('read failure'); })).toThrow('未自动切换');
  });
});
