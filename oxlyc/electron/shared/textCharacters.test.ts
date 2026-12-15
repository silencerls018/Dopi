import { expect, it } from 'vitest'
import {
  asciiControl, asciiControls, c0Control, invalidFilenameCharacter, invalidFilenameCharacters,
} from './textCharacters'

it('distinguishes C0, DEL and filename punctuation without stripping Unicode', () => {
  const text = '片段🎬' + Array.from({ length: 256 }, (_, i) => String.fromCharCode(i)).join('')
  const chars = Array.from(text)
  const control = (c: string) => c.charCodeAt(0) < 32
  const ascii = (c: string) => control(c) || c.charCodeAt(0) === 127
  const filename = (c: string) => control(c) || '<>:"/\\|?*'.includes(c)
  expect(chars.filter(char => c0Control.test(char))).toEqual(chars.filter(control))
  for (const [one, all, match] of [
    [asciiControl, asciiControls, ascii],
    [invalidFilenameCharacter, invalidFilenameCharacters, filename],
  ] as const) {
    expect(chars.filter(char => one.test(char))).toEqual(chars.filter(match))
    expect(text.replace(all, '_')).toBe(chars.map(char => match(char) ? '_' : char).join(''))
  }
})
