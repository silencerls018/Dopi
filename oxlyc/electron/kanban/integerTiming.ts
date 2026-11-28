import { sourceText } from '../i18n/uiText'
import { crewDurationSeconds } from './crewValueNormalization';
import type { CrewContractIssue } from './crewContractTypes';

const TIME_FIELDS = new Set(['duration', 'duration_seconds', 'total_duration', 'start_seconds', 'end_seconds']);

/** An opt-in production contract, not a claim about model timing precision. */
export function validateIntegerTiming(value: unknown, taskId: string, path = 'result'): CrewContractIssue[] {
  if (Array.isArray(value)) return value.flatMap((item, index) => validateIntegerTiming(item, taskId, `${path}[${index}]`));
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, item]) => {
    if (!TIME_FIELDS.has(key) && key !== 'time_range') return validateIntegerTiming(item, taskId, `${path}.${key}`);
    const seconds = crewDurationSeconds(item);
    const hasFractionalOperand = typeof item === 'string' && (item.normalize('NFKC').match(/\d+\.\d+/g) || []).some(number => !Number.isInteger(Number(number)));
    const valid = key === 'time_range' ? !hasFractionalOperand : seconds !== null && Number.isInteger(seconds) && !hasFractionalOperand;
    return valid ? [] : [{
      code: 'integer_timing', taskId, path: `${path}.${key}`, message: sourceText('durationsAndEventTimingMustUseIntegerSeconds'),
    }];
  });
}
