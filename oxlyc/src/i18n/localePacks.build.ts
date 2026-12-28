import type { Resource } from 'i18next'
import { importWithRetry } from '../ui/chunkLoad'
import { reloadRendererWindow } from '../ui/reloadRendererWindow'
import { resolveInitialLocale, type AppLocale } from './locale'

export async function loadLocalePack(locale: AppLocale): Promise<Resource> {
  const module = await importWithRetry(() => locale === 'en'
    ? import('virtual:dopi/locale-en')
    : import('virtual:dopi/locale-zh-CN'))
  return module.default
}

async function start(locale: AppLocale) {
  try {
    return { locale, resources: await loadLocalePack(locale) }
  } catch (error) {
    // A damaged pack should not lock the user out or overwrite their saved preference.
    console.error('Failed to load preferred locale', locale, error)
    const fallback: AppLocale = locale === 'en' ? 'zh-CN' : 'en'
    try {
      return { locale: fallback, resources: await loadLocalePack(fallback) }
    } catch (fallbackError) {
      const shell = document.getElementById('oxlyc-boot-shell')
      if (shell) {
        const button = document.createElement('button')
        button.textContent = locale === 'en' ? 'Language files unavailable. Reload' : '无法读取语言包，点击重新加载'
        button.onclick = reloadRendererWindow
        shell.setAttribute('aria-busy', 'false')
        shell.replaceChildren(button)
      }
      throw fallbackError
    }
  }
}

// Wait before any module-level i18n.t() calls, including those outside React.
const initial = await start(resolveInitialLocale())
export const initialLocale = initial.locale
export const initialResources = initial.resources
export const loadedLocales = new Set([initialLocale])
