import { describe, expect, it } from 'vitest';
import { validateIntegerTiming } from './integerTiming';

describe('integer-second production policy', () => {
  it('checks only temporal fields, preserving fractional optics and other numbers', () => {
    expect(validateIntegerTiming({ duration: 5, events: [{ start_seconds: 0, end_seconds: 4 }], lens: 24.5 }, 't')).toEqual([]);
  });
  it('rejects fractional and invalid temporal values without rounding', () => {
    const value = { cuts: [{ duration: 5.5, events: [{ start_seconds: 0.5, end_seconds: 'invalid' }] }] };
    expect(validateIntegerTiming(value, 't').map(issue => issue.path)).toEqual(['result.cuts[0].duration', 'result.cuts[0].events[0].start_seconds', 'result.cuts[0].events[0].end_seconds']);
    expect(value.cuts[0].duration).toBe(5.5);
  });
  it('rejects fractional endpoints even when an interval has an integer duration', () => {
    expect(validateIntegerTiming({ duration: '1.5–5.5 秒', time_range: '0.5–2.5s' }, 't').map(issue => issue.path)).toEqual(['result.duration', 'result.time_range']);
    expect(validateIntegerTiming({ duration: '1–5 秒', time_range: '0–2s' }, 't')).toEqual([]);
  });
});
