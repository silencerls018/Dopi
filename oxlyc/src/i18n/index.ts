import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import { getDesktopBridge } from '../desktop/bridge'
import { setUiTextLocale } from '../../electron/i18n/uiText'

import { DEFAULT_LOCALE, isAppLocale, LOCALE_STORAGE_KEY, SUPPORTED_LOCALES, type AppLocale } from './locale'
import { initialLocale, initialResources, loadedLocales, loadLocalePack } from './localePacks'

export { DEFAULT_LOCALE, isAppLocale, LOCALE_STORAGE_KEY, readStoredLocale, SUPPORTED_LOCALES, type AppLocale } from './locale'

function syncDocumentLocale(locale: AppLocale): void {
  if (typeof document !== 'undefined') document.documentElement.lang = locale
}

function syncDesktopLocale(locale: AppLocale): void {
  if (typeof window !== 'undefined') getDesktopBridge()?.i18n?.setLocale(locale)
}

setUiTextLocale(initialLocale)
i18n.on('languageChanged', setUiTextLocale)

void i18n.use(initReactI18next).init({
  resources: initialResources,
  lng: initialLocale,
  fallbackLng: DEFAULT_LOCALE,
  supportedLngs: [...SUPPORTED_LOCALES],
  nonExplicitSupportedLngs: false,
  interpolation: { escapeValue: false },
  returnNull: false,
  initAsync: false,
})

syncDocumentLocale(initialLocale)
syncDesktopLocale(initialLocale)

let switchRequest = 0

export async function setAppLocale(locale: AppLocale): Promise<void> {
  const request = ++switchRequest
  if (!loadedLocales.has(locale)) {
    // Keep the working language (including native UI and preference) until the new dictionary is ready.
    try {
      const pack = await loadLocalePack(locale)
      if (request !== switchRequest) return
      i18n.addResourceBundle(locale, 'translation', pack[locale].translation)
      loadedLocales.add(locale)
    } catch (error) {
      if (request !== switchRequest) return
      throw error
    }
  }
  try {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, locale)
  } catch {
    // localStorage 不可用时仍允许本次会话切换。
  }
  syncDocumentLocale(locale)
  syncDesktopLocale(locale)
  await i18n.changeLanguage(locale)
}

export function getAppLocale(): AppLocale {
  return isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE
}

export default i18n
