import { describe, expect, it } from 'vitest';
import { assertNativeReasoning, nativeReasoning } from './reasoning';

describe('native canvas reasoning capabilities', () => {
  it('keeps Codex defaults only when advertised, even if medium exists', () => {
    expect(nativeReasoning(['low', 'medium'], 'low').defaultReasoningEffort).toBe('low');
    expect(nativeReasoning(['low', 'medium'], 'max')).not.toHaveProperty('defaultReasoningEffort');
    expect(nativeReasoning(['low', 'medium'])).not.toHaveProperty('defaultReasoningEffort');
  });
  it('never downshifts an explicit provider default or invents a minimum', () => {
    expect(nativeReasoning(['low', 'high', 'max'], 'max')).toEqual({ reasoningEfforts: ['low', 'high', 'max'], defaultReasoningEffort: 'max' });
    expect(nativeReasoning(['none', 'minimal'], 'none').defaultReasoningEffort).toBe('none');
    expect(nativeReasoning(['high'], 'high').defaultReasoningEffort).toBe('high');
  });
  it('does not invent tiers or defaults for unknown capabilities', () => {
    expect(nativeReasoning(undefined, 'high')).toEqual({}); expect(nativeReasoning([], 'high')).toEqual({});
    expect(nativeReasoning(['new-tier', 'different'], 'different').defaultReasoningEffort).toBe('different');
    expect(nativeReasoning(['new-tier', 'different'], 'high')).not.toHaveProperty('defaultReasoningEffort');
    expect(nativeReasoning(['low', 'low', null, 'bad value'], 'high')).toEqual({ reasoningEfforts: ['low'] });
  });
  it('rejects a stale or unsupported explicit selection instead of clamping', () => {
    expect(() => assertNativeReasoning({ name: 'Hy4', reasoningEfforts: ['high'] }, 'low')).toThrow('不支持');
    expect(() => assertNativeReasoning({ name: 'unknown' }, 'medium')).toThrow('无法确认');
  });
});
