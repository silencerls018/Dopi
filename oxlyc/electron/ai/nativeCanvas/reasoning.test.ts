import { describe, expect, it } from 'vitest';
import { assertNativeReasoning, nativeReasoning } from './reasoning';

describe('native canvas reasoning capabilities', () => {
  it('preserves medium intent while selecting only declared levels, not expensive provider defaults', () => {
    expect(nativeReasoning(['low', 'high', 'max'], 'max')).toEqual({ reasoningEfforts: ['low', 'high', 'max'], defaultReasoningEffort: 'low' });
    expect(nativeReasoning(['high'], 'high').defaultReasoningEffort).toBe('high');
    expect(nativeReasoning(['xhigh', 'high'], 'xhigh').defaultReasoningEffort).toBe('high');
    expect(nativeReasoning(['minimal', 'medium', 'high'], 'high').defaultReasoningEffort).toBe('medium');
    expect(nativeReasoning(['none', 'minimal'], 'none').defaultReasoningEffort).toBe('minimal');
  });
  it('does not invent tiers or defaults for unknown capabilities', () => {
    expect(nativeReasoning(undefined, 'high')).toEqual({}); expect(nativeReasoning([], 'high')).toEqual({});
    expect(nativeReasoning(['new-tier', 'different'], 'different').defaultReasoningEffort).toBe('different');
    expect(nativeReasoning(['new-tier', 'different'], 'high')).not.toHaveProperty('defaultReasoningEffort');
    expect(nativeReasoning(['low', 'low', null, 'bad value'], 'high')).toEqual({ reasoningEfforts: ['low'], defaultReasoningEffort: 'low' });
  });
  it('rejects a stale or unsupported explicit selection instead of clamping', () => {
    expect(() => assertNativeReasoning({ name: 'Hy4', reasoningEfforts: ['high'] }, 'low')).toThrow('不支持');
    expect(() => assertNativeReasoning({ name: 'unknown' }, 'medium')).toThrow('无法确认');
  });
});
