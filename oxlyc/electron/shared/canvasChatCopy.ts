import { getUiTextLocale } from '../i18n/uiText'

/** Display copy only. Keep tool instructions, stored choice values and user text intact.
 * Interpolate once so braces and replacement characters in names are preserved. */
export function chatText(zh: string, en: string, ...values: unknown[]): string {
  const text = getUiTextLocale() === 'en' ? en : zh
  return values.length ? text.replace(/\{(\d+)\}/g, (_, index: string) => String(values[Number(index) - 1])) : text
}
