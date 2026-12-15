import { expect, it } from 'vitest'
import { preferredHermesLocale } from './botWebappLocale'

it.each([
  [['zh-CN', 'en'], 'zh'], [['zh_SG.UTF-8'], 'zh'], [['zh-Hans-HK'], 'zh'],
  [['zh-TW'], 'zh-hant'], [['zh-HK'], 'zh-hant'], [['zh-MO'], 'zh-hant'], [['zh-Hant-CN'], 'zh-hant'],
  [['en-GB', 'zh-CN'], 'en'], [['invalid_tag_tag', 'hi', 'ja-JP'], 'ja'], [[], 'en'],
])('maps preferred UI languages %j to the native Hermes catalog %s', (input, expected) => {
  expect(preferredHermesLocale(input as string[])).toBe(expected)
})
