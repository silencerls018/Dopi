import i18n from './index'
import { enModelDisplayText } from './locales/modelDisplayText'
import { translateUiSourceText } from '../../electron/i18n/uiText'

export function translateModelDisplayText(value: string): string {
  const language = i18n.resolvedLanguage || i18n.language
  return language.startsWith('en') ? (enModelDisplayText[value] ?? translateUiSourceText(value)) : value
}

/** Preserve the account's model name and translate only the desktop branding. */
export function translateDoubaoPickerLabel(value: string): string {
  if (value === '豆包桌面端') return translateModelDisplayText(value)
  return (i18n.resolvedLanguage || i18n.language).startsWith('en') ? value.replace(/^豆包 · /, 'Doubao · ') : value
}
