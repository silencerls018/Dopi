import type { Plugin } from 'vite'
import { en, zhCN } from '../src/i18n/resources'

type Dictionary = Record<string, unknown>

// Keep the same zh-CN fallback for untranslated keys without bundling both languages.
function missingEntries(source: Dictionary, target: Dictionary): Dictionary {
  const missing: Dictionary = {}
  for (const [key, value] of Object.entries(source)) {
    const translated = target[key]
    if (translated == null) {
      missing[key] = value
    } else if (typeof value === 'object' && value && typeof translated === 'object') {
      const nested = missingEntries(value as Dictionary, translated as Dictionary)
      if (Object.keys(nested).length) missing[key] = nested
    }
  }
  return missing
}

// One bilingual source of truth, two self-contained local chunks. Importing the
// bilingual modules in both chunks would move both languages into a shared chunk.
export function localePackPlugin(): Plugin {
  const packs = new Map<string, Dictionary>([
    ['virtual:dopi/locale-zh-CN', { 'zh-CN': { translation: zhCN } }],
    ['virtual:dopi/locale-en', {
      en: { translation: en },
      // crewRoleLabel identifies built-ins by their original Chinese names.
      'zh-CN': { translation: { ...missingEntries(zhCN, en), assistantRoles: zhCN.assistantRoles } },
    }],
  ])
  return {
    name: 'dopi-locale-packs',
    apply: 'build',
    enforce: 'pre',
    resolveId(source, importer) {
      if (source === './localePacks' && importer?.endsWith('/src/i18n/index.ts')) {
        return this.resolve('./localePacks.build.ts', importer)
      }
      if (packs.has(source)) return '\0' + source
    },
    load(id) {
      if (!id.startsWith('\0virtual:dopi/locale-')) return
      const pack = packs.get(id.slice(1))
      if (pack) return 'export default ' + JSON.stringify(pack)
    },
  }
}
