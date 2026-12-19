/** Hermes 1.0's bundled Desktop/Webapp catalog IDs. Keep OS priority order
 * when more than one of the user's preferred UI languages is available. */
const languages = new Set(['en', 'ja', 'fr', 'de', 'es', 'ar', 'ru'])

export function preferredHermesLocale(preferred: readonly string[]): string {
  for (const tag of preferred) {
    try {
      const locale = new Intl.Locale(tag.split(/[.@]/)[0].replaceAll('_', '-'))
      if (locale.language === 'zh') return locale.maximize().script === 'Hant' ? 'zh-hant' : 'zh'
      if (languages.has(locale.language)) return locale.language
    } catch { /* Continue with the next OS preference. */ }
  }
  return 'en'
}
