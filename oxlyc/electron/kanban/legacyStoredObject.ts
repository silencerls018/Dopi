/** Strict data-only compatibility for historical Python repr(dict) deliveries.
 * No eval, identifier resolution, function calls, tuples, or syntax repair.
 * Semantic crew validation remains the caller's responsibility.
 */
export function parseLegacyStoredObject(source: string): Record<string, unknown> | null {
  if (source.length > 8_000_000 || !source.trimStart().startsWith('{')) return null
  let pos = 0
  let nodes = 0
  const fail = (): never => { throw new Error('Invalid stored literal') }
  const space = () => { while (/\s/.test(source[pos] ?? '') && pos < source.length) pos++ }
  const string = (): string => {
    const quote = source[pos++]
    let value = ''
    while (pos < source.length) {
      const char = source[pos++]
      if (char === quote) return value
      if (char === '\n' || char === '\r' || char.charCodeAt(0) < 32) fail()
      if (char !== '\\') { value += char; continue }
      const escaped = source[pos++]
      const simple: Record<string, string> = { '\\': '\\', "'": "'", '"': '"', n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', a: '\x07', v: '\x0b' }
      if (Object.hasOwn(simple, escaped)) { value += simple[escaped]; continue }
      const width = escaped === 'x' ? 2 : escaped === 'u' ? 4 : escaped === 'U' ? 8 : 0
      if (!width) fail()
      const hex = source.slice(pos, pos + width)
      if (hex.length !== width || !/^[0-9a-f]+$/i.test(hex)) fail()
      const code = Number.parseInt(hex, 16)
      if (code > 0x10ffff) fail()
      value += String.fromCodePoint(code)
      pos += width
    }
    return fail()
  }
  const read = (depth: number): unknown => {
    if (depth > 64 || ++nodes > 200_000) fail()
    space()
    const char = source[pos]
    if (char === '"' || char === "'") return string()
    if (char === '{' || char === '[') {
      pos++
      const object = char === '{'
      const end = object ? '}' : ']'
      const entries: Record<string, unknown> = Object.create(null)
      const list: unknown[] = []
      space()
      if (source[pos] === end) { pos++; return object ? entries : list }
      while (pos < source.length) {
        if (object) {
          space()
          if (source[pos] !== '"' && source[pos] !== "'") fail()
          const key = string()
          if (Object.hasOwn(entries, key)) fail()
          space()
          if (source[pos++] !== ':') fail()
          entries[key] = read(depth + 1)
        } else list.push(read(depth + 1))
        space()
        if (source[pos] === end) { pos++; return object ? entries : list }
        if (source[pos++] !== ',') fail()
        space()
        if (source[pos] === end) { pos++; return object ? entries : list }
      }
      return fail()
    }
    for (const [token, value] of [['True', true], ['False', false], ['None', null]] as const) {
      if (source.startsWith(token, pos)) { pos += token.length; return value }
    }
    const number = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(source.slice(pos))
    if (!number) return fail()
    const value = Number(number[0])
    if (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value))) fail()
    pos += number[0].length
    return value
  }
  try {
    const value = read(0)
    space()
    return pos === source.length && value !== null && typeof value === 'object' && !Array.isArray(value)
      ? value as Record<string, unknown> : null
  } catch { return null }
}
