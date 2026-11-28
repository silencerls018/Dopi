/** Antigravity emits both ordinary JSON and individually JSON-encoded fields. */
export function decodeAntigravityToolInput(value: unknown, depth = 0): unknown {
  if (depth > 8) return value
  if (typeof value === 'string') {
    try { return decodeAntigravityToolInput(JSON.parse(value), depth + 1) } catch { return value }
  }
  if (Array.isArray(value)) return value.map(item => decodeAntigravityToolInput(item, depth + 1))
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, decodeAntigravityToolInput(item, depth + 1)]))
  return value
}
