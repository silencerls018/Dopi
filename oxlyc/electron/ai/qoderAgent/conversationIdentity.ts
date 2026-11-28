import crypto from 'node:crypto';

export function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.entries(value).filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`).join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}
export const digest = (value: unknown) => crypto.createHash('sha256').update(stable(value)).digest('hex');

// Match Hermes' send-time JSON canonicalization (including escaped Unicode),
// without changing stored messages or treating repaired/malformed JSON as equal.
export function argumentIdentity(value: unknown): unknown {
  if (typeof value !== 'string') return { raw: value };
  try {
    const parsed = JSON.parse(value, (_key, item) => {
      if (typeof item === 'number' && (!Number.isFinite(item) || (Number.isInteger(item) && !Number.isSafeInteger(item)))) throw new Error('lossy number');
      return item;
    });
    return { json: parsed };
  } catch { return { raw: value }; }
}
