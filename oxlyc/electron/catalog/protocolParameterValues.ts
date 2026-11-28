import type { JsonRecord } from '../jsonUtils';
import type { Model } from './types';

/** Empty optional settings mean "use provider default", never zero or an empty wire value. */
export function protocolParameterValues(model: Model, params: JsonRecord): JsonRecord {
  const meta = model.meta as { parameters?: Array<{ key: string; optional?: boolean }> } | undefined;
  if (!Array.isArray(meta?.parameters)) return params;
  const result = { ...params };
  for (const control of meta.parameters) {
    if (control.optional && (result[control.key] === null || result[control.key] === '')) delete result[control.key];
  }
  return result;
}
