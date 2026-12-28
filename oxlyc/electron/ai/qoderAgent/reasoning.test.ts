import { expect, it } from 'vitest';
import { qoderAccountModels, qoderReasoningEfforts, selectQoderModel } from './reasoning';

const model = { value: 'fast', displayName: 'Fast', description: '', efforts: ['high', 'low'] };

it('derives settings and canvas choices from each enabled model, never a generic CLI list', () => {
  expect(qoderReasoningEfforts({ ...model, supportsDisabled: true })).toEqual(['none', 'low', 'high']);
  expect(qoderReasoningEfforts({ ...model, isReasoning: false })).toEqual([]);
  expect(qoderReasoningEfforts({ ...model, efforts: [] })).toEqual([]);
  expect(qoderReasoningEfforts({ ...model, efforts: [], supportsDisabled: true })).toEqual([]);
  expect(qoderReasoningEfforts({ ...model, isEnabled: false })).toEqual([]);
  expect(qoderReasoningEfforts({ ...model, efforts: [], thinking_config: {
    enabled: { efforts: { high: {}, minimal: {} } }, disabled: {},
  } })).toEqual(['none', 'minimal', 'high']);
  expect(qoderAccountModels([model, { ...model, value: 'closed', displayName: 'Closed', isEnabled: false }]))
    .toEqual([{ name: 'Fast', reasoningEfforts: ['low', 'high'] }]);
});

it('uses canonical IDs before labels, refuses disabled IDs and fails closed on ambiguous legacy names', () => {
  const collision = { ...model, value: 'other', displayName: 'fast' };
  const duplicate = { ...model, value: 'slow' };
  expect(selectQoderModel([collision, model], 'fast')).toBe(model);
  expect(() => selectQoderModel([collision, { ...model, isEnabled: false }], 'fast')).toThrow('不可用');
  expect(() => selectQoderModel([{ ...model, isDefault: true, isEnabled: false }])).toThrow('不可用');
  expect(() => selectQoderModel([model, duplicate], 'Fast')).toThrow('不可用');
  expect(selectQoderModel([model], 'Fast')).toBe(model);
  const automatic = { ...model, value: 'auto', displayName: '自动' };
  expect(selectQoderModel([automatic], 'Auto')).toBe(automatic);
  expect(qoderAccountModels([collision, model, duplicate]).map(choice => choice.name)).toEqual(['other', 'fast', 'slow']);
});
