import { describe, expect, it } from 'vitest';
import { ensureCrewDispatcherConfig, retireLegacyCrewDispatcherConfig } from './crewDispatcherConfig';
import { parse } from 'yaml';

describe('native Hermes dispatcher configuration', () => {
  it.each(['# user settings\nkanban:\n  auto_decompose: true\n  max_workers: 3\n', 'model: custom', 'kanban: ['])('leaves user configuration untouched', text => {
    expect(ensureCrewDispatcherConfig(text)).toBe(text);
  });
  it('retires old forced defaults while preserving unrelated native settings', () => {
    const text = 'model: selected-model\nkanban:\n  auto_decompose: false\n  orchestrator_profile: film-director\n  default_assignee: film-director\n  max_workers: 2\n';
    const next = retireLegacyCrewDispatcherConfig(text);
    expect(parse(next)).toEqual({ model: 'selected-model', kanban: { max_workers: 2 } });
    expect(retireLegacyCrewDispatcherConfig(next)).toBe(next);
  });
  it('keeps an explicit native enabled setting and custom routing intact', () => {
    const text = 'kanban:\n  auto_decompose: true\n  orchestrator_profile: custom-director\n';
    expect(retireLegacyCrewDispatcherConfig(text)).toBe(text);
  });
});
