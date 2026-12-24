export type RuntimeErrorContext = { phase?: string; operation?: 'prepare' | 'repair' | 'update'; releaseId?: string; occurredAt?: string };

/** Cleanup diagnostics must not replace the operation that originally failed. */
export function runtimeCleanupError(code: string, failure: unknown, cleanup: unknown): AggregateError {
  return new AggregateError([failure, cleanup], code, { cause: failure });
}

const redacted = '[REDACTED]';
function sensitiveField(key: string): boolean {
  const normalized = key.replace(/[-_\s]/g, '').toLowerCase();
  return /^(authorization|proxyauthorization|cookie|setcookie|password|passwd|passphrase|token|accesstoken|refreshtoken|idtoken|authtoken|bearertoken|apikey|clientsecret|secret|privatekey|credential|credentials|xapikey|xauthtoken|xamzsecuritytoken)$/.test(normalized)
    || /(?:password|passwd|passphrase|clientsecret|privatekey|apikey|accesstoken|refreshtoken|authtoken|bearertoken)$/.test(normalized)
    || /[_-](?:token|secret)$/i.test(key);
}
function sensitiveQuery(key: string): boolean {
  return sensitiveField(key) || /^(key|code|sig|signature|x-amz-signature|x-amz-credential|x-goog-signature|x-goog-credential)$/i.test(key);
}
export function sanitizePortableRuntimeDiagnosticText(text: string, secretValues: readonly string[] = []): string {
  let safe = text;
  for (const secret of [...new Set(secretValues.filter(Boolean))].sort((a, b) => b.length - a.length)) safe = safe.split(secret).join(redacted);
  return safe
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, redacted)
    .replace(/https?:\/\/[^\s<>"'`]+/gi, value => {
      try {
        const url = new URL(value);
        if (url.username) url.username = redacted;
        if (url.password) url.password = redacted;
        for (const key of new Set(url.searchParams.keys())) if (sensitiveQuery(key)) url.searchParams.set(key, redacted);
        return url.toString();
      } catch { return value; }
    })
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, `Bearer ${redacted}`)
    .replace(/(["']?\b(?:authorization|proxy-authorization|cookie|set-cookie)["']?\s*[:=]\s*)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\r\n,}]+)/gi, `$1${redacted}`)
    .replace(/(\b(?:[A-Za-z0-9]+[_-])*(?:password|passwd|passphrase|(?:access|refresh|id|auth)[_-]?token|token|api[_-]?key|client[_-]?secret|private[_-]?key|secret)["']?\s*[:=]\s*)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s&,;}\]]+)/gi, `$1${redacted}`);
}
const cleanText = sanitizePortableRuntimeDiagnosticText;

/** Full diagnostic chains for local display/copy. Authentication material is
 * removed without hiding hosts, file paths, HTTP statuses or validation names. */
export function formatPortableRuntimeError(error: unknown, context: RuntimeErrorContext = {}): string {
  const seen = new WeakSet<object>();
  const serialize = (value: unknown, field = ''): unknown => {
    if (sensitiveField(field)) return redacted;
    if (typeof value === 'string') return cleanText(value);
    if (value === null || typeof value === 'number' || typeof value === 'boolean') return value;
    if (value === undefined) return '[undefined]';
    if (typeof value !== 'object') return cleanText(String(value));
    if (seen.has(value)) return '[Circular or repeated reference]';
    seen.add(value);
    if (Array.isArray(value)) return value.map(item => serialize(item));
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? 'Invalid Date' : value.toISOString();
    if (value instanceof Map) return [...value.entries()].map(([key, item]) => [cleanText(String(key)), serialize(item, String(key))]);
    if (value instanceof Set) return [...value.values()].map(item => serialize(item));
    const output: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    const known = value instanceof Error ? ['name', 'message', 'stack', 'code', 'errno', 'syscall', 'path', 'address', 'port', 'cause', 'errors'] : [];
    for (const key of new Set([...known, ...Object.getOwnPropertyNames(value)])) {
      try {
        if (!(key in value)) continue;
        if (sensitiveField(key)) { output[cleanText(key)] = redacted; continue; }
        output[cleanText(key)] = serialize((value as Record<string, unknown>)[key], key);
      } catch (readError) { output[cleanText(key)] = `[Unreadable property: ${cleanText(String(readError))}]`; }
    }
    if (!Object.keys(output).length) {
      try { return cleanText(String(value)); } catch { return Object.prototype.toString.call(value); }
    }
    return output;
  };
  return JSON.stringify({ ...context, error: serialize(error) }, null, 2);
}
