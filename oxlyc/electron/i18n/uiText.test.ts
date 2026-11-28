import { afterEach, describe, expect, it } from 'vitest'
import { getUiTextLocale, setUiTextLocale, sourceText, translateUiSourceText, uiMessages, uiText } from './uiText'
import { elevenLabsArchetype } from '../catalog/elevenLabsSchema'

afterEach(() => setUiTextLocale('zh-CN'))

describe('shared interface text', () => {
  it('provides English text with the same interpolation fields as the source', () => {
    const fields = (value: string) => [...value.matchAll(/\{\{(\w+)\}\}/g)].map(match => match[1]).sort()
    for (const [key, row] of Object.entries(uiMessages)) {
      expect(row.en.trim(), key).not.toBe('')
      expect(row.en, key).not.toMatch(/[\u3400-\u9fff]/u)
      expect(fields(row.en), key).toEqual(fields(row.zh))
    }
  })

  it('switches display copy in both directions without changing stable source text', () => {
    expect(uiText('musicWorkspace')).toBe('音乐工作台')
    setUiTextLocale('en-US')
    expect(getUiTextLocale()).toBe('en')
    expect(uiText('musicWorkspace')).toBe('Music workspace')
    expect(sourceText('musicWorkspace')).toBe('音乐工作台')
    setUiTextLocale('zh-CN')
    expect(uiText('musicWorkspace')).toBe('音乐工作台')
  })

  it('preserves interpolation values, including replacement tokens and braces', () => {
    setUiTextLocale('en')
    expect(uiText('preview', { value1: '$& {{value2}} 名字' })).toBe('Preview $& {{value2}} 名字')
  })

  it('localizes curated model display labels without changing saved schemas or request values', () => {
    const metadata = { elevenLabs: { capability: 'music' } }
    const source = elevenLabsArchetype('music_v2', metadata)
    setUiTextLocale('en')
    expect(elevenLabsArchetype('music_v2', metadata)).toEqual(source)
    expect(translateUiSourceText('纯音乐')).toBe('Instrumental')
    expect(translateUiSourceText('30 秒')).toBe('30 seconds')
    expect(translateUiSourceText('private-model-123')).toBe('private-model-123')
    expect(translateUiSourceText('')).toBe('')
    setUiTextLocale('zh-CN')
    expect(translateUiSourceText('纯音乐')).toBe('纯音乐')
  })
})
