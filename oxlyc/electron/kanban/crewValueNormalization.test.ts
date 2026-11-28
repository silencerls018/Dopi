import { describe, expect, it } from 'vitest';
import { crewDurationSeconds, normalizeCrewSeconds } from './crewValueNormalization';

describe('meaning-preserving crew durations', () => {
  it.each([4, '4', '4S', '4s', '4秒', '4 秒', '４Ｓ', '4 seconds', '4秒钟', '00:04', '0:00:04'])('reads %s as four seconds', value => {
    expect(crewDurationSeconds(value)).toBe(4);
  });
  it.each(['', ' ', null, undefined, true, {}, [], '4或5秒', '约4秒', '4秒（实际5秒）', '4秒(含停顿)', '4ms', '4S5', '4 0秒', '-4', '00:60', '1:60:00', Infinity, NaN])('does not guess %s', value => {
    expect(crewDurationSeconds(value)).toBeNull();
    expect(normalizeCrewSeconds(value)).toBe(value);
  });
  it('preserves real differences, zero and fractional values for domain validation', () => {
    expect(crewDurationSeconds('5秒')).toBe(5);
    expect(crewDurationSeconds('0秒')).toBe(0);
    expect(crewDurationSeconds('4.5秒')).toBe(4.5);
    expect(crewDurationSeconds('01:04')).toBe(64);
  });
  it('retains verified legacy sum annotations but rejects contradictory ones', () => {
    expect(crewDurationSeconds('10秒（CUT_1 4秒 + CUT_2 6秒）')).toBe(10);
    expect(crewDurationSeconds('10秒（CUT_1 4秒 + CUT_2 7秒）')).toBeNull();
  });
});
