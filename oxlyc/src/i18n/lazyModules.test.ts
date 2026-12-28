import { afterEach, expect, it } from 'vitest'
import i18n from './index'
import { moduleDisplayName } from './locales/lazyModules'

afterEach(async () => { await i18n.changeLanguage('zh-CN') })

it('localizes the failure label at display time and keeps component identities stable', async () => {
  const label = '通用'
  const failure = () => i18n.t('errors.chunkFailed', { label: moduleDisplayName(label, i18n.language) })
  expect(failure()).toBe('通用加载失败')
  await i18n.changeLanguage('en')
  expect(failure()).toBe('Failed to load general settings')
  expect(moduleDisplayName('Custom name', 'en')).toBe('Custom name')
  expect(i18n.t('libraries.sidebar.resize')).toBe('Drag to resize sidebar')
  await i18n.changeLanguage('zh-CN')
  expect(failure()).toBe('通用加载失败')
})
