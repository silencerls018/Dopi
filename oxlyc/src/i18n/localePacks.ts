import type { Resource } from 'i18next'
import { resolveInitialLocale, SUPPORTED_LOCALES, type AppLocale } from './locale'
import { resources } from './resources'

// Plain source imports (including tools and dev fixtures) remain synchronous.
// The production renderer substitutes localePacks.build.ts via localePackPlugin.
export const initialLocale = resolveInitialLocale()
export const initialResources = resources
export const loadedLocales = new Set<AppLocale>(SUPPORTED_LOCALES)
export async function loadLocalePack(locale: AppLocale): Promise<Resource> {
  return { [locale]: resources[locale] }
}
