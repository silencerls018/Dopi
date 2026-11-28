import { describe, expect, it } from 'vitest'
import { parseLegacyStoredObject as parse } from './legacyStoredObject'

describe('data-only legacy storage compatibility', () => {
  it('preserves strings, escapes, arrays, nulls and booleans', () => {
    expect(parse(String.raw`{'schema': 'director-plan/v1', 'brief': {'name': '中文', 'text': 'a\n\'b\"\\c', 'x': [True, False, None, -2.5, 1e2], 'unicode': '\u4e2d\U0001f600'},}`))
      .toEqual({ schema: 'director-plan/v1', brief: { name: '中文', text: 'a\n\'b"\\c', x: [true, false, null, -2.5, 100], unicode: '中😀' } })
  })
  it.each(["{'x': __import__('os').getcwd()}", "{'x': (1,2)}", "{'x': NaN}", "{'x': Infinity}", "{'x': 1e999}", "{'x': 9007199254740993}", "{'x':1} garbage", "{'x':1,'x':2}", "{'x':01}", "{1:'x'}", "{'x': set()}", "{'x': '\\q'}"])
    ('rejects unsupported or lossy data: %s', source => { expect(parse(source)).toBeNull() })
  it('rejects excessive depth and isolates special property names', () => {
    expect(parse("{'x':" + '['.repeat(70) + '0' + ']'.repeat(70) + '}')).toBeNull()
    const parsed = parse("{'__proto__': {'polluted': True}}")!
    expect(Object.getPrototypeOf(parsed)).toBeNull()
    expect(Object.hasOwn(parsed, '__proto__')).toBe(true)
    expect(Object.hasOwn({}, 'polluted')).toBe(false)
  })
})
