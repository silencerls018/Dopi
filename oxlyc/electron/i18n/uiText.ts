import { uiRuntime } from './uiRuntime'
import { uiWorkbench } from './uiWorkbench'
import { uiCanvas } from './uiCanvas'
import { uiMedia } from './uiMedia'

// This module deliberately has no Electron or React dependency: catalog schemas
// are used in both processes. The existing locale owners synchronize it on change.
export const uiMessages = { ...uiRuntime, ...uiWorkbench, ...uiCanvas, ...uiMedia }
export type UiTextKey = keyof typeof uiMessages
type Values = Record<string, unknown>
let locale: 'zh-CN' | 'en' = 'zh-CN'

export function setUiTextLocale(value: string): void {
  locale = value.toLowerCase().startsWith('en') ? 'en' : 'zh-CN'
}

export function getUiTextLocale(): 'zh-CN' | 'en' { return locale }

function format(text: string, values: Values): string {
  return text.replace(/\{\{(\w+)\}\}/g, (token, name: string) =>
    Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : token)
}

/** Display copy, evaluated in the current app language. */
export function uiText(key: UiTextKey, values: Values = {}): string {
  return format(uiMessages[key][locale === 'en' ? 'en' : 'zh'], values)
}

/** Stable source for persisted metadata and agent-facing contracts. Never localize
 * these values in storage or model requests; translate catalog labels at display. */
export function sourceText(key: UiTextKey, values: Values = {}): string {
  return format(uiMessages[key].zh, values)
}

const exact = new Map<string, string>(Object.values(uiMessages).filter(row => !row.zh.includes('{{')).map(row => [row.zh, row.en]))
const escapePattern = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const templates = Object.values(uiMessages).filter(row => row.zh.includes('{{')).map(row => {
  const names: string[] = []
  const pattern = row.zh.split(/(\{\{\w+\}\})/g).map(part => {
    const match = /^\{\{(\w+)\}\}$/.exec(part)
    if (!match) return escapePattern(part)
    names.push(match[1])
    return '([\\s\\S]*?)'
  }).join('')
  return { regex: new RegExp(`^${pattern}$`), names, english: row.en }
})

/** Used only for curated model display metadata, never user-authored content. */
export function translateUiSourceText(value: string): string {
  if (locale !== 'en') return value
  const translated = exact.get(value)
  if (translated !== undefined) return translated
  for (const template of templates) {
    const match = template.regex.exec(value)
    if (match) return format(template.english, Object.fromEntries(template.names.map((name, index) => [name, match[index + 1]])))
  }
  return value
}
