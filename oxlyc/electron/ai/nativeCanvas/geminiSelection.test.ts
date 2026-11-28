import { expect, it } from 'vitest';
import { geminiModelOptions } from './geminiSelection';

it('preserves grouped, unknown-family and legacy model IDs exactly', () => {
  expect(geminiModelOptions({ configOptions: [{ id: 'model', options: [
    { value: 'brand-new/Model_v2', name: 'New model' }, { options: [{ value: 'claude', name: 'Claude' }] },
  ] }] })).toEqual([{ value: 'brand-new/Model_v2', name: 'New model' }, { value: 'claude', name: 'Claude' }]);
  expect(geminiModelOptions({ models: { availableModels: [{ modelId: 'legacy-high', name: 'Legacy (High)' }] } }))
    .toEqual([{ value: 'legacy-high', name: 'Legacy (High)' }]);
});

it('does not revive stale legacy choices when the current config catalog is explicitly empty', () => {
  expect(geminiModelOptions({ configOptions: [{ id: 'model', options: [] }], models: { availableModels: [{ modelId: 'stale' }] } })).toEqual([]);
});
