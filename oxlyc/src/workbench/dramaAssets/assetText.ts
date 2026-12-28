import { getUiTextLocale } from '../../../electron/i18n/uiText'
import { library } from '../../i18n/locales/dramaAssets/library'
import { characters } from '../../i18n/locales/dramaAssets/characters'
import { generation } from '../../i18n/locales/dramaAssets/generation'
import { studio } from '../../i18n/locales/dramaAssets/studio'
import { workflow } from '../../i18n/locales/dramaAssets/workflow'
import { review } from '../../i18n/locales/dramaAssets/review'

const english = { ...library, ...characters, ...generation, ...studio, ...workflow, ...review }

/** Only Dopi interface strings belong here. Keep user names, script text,
 * stored values, and prompts separate from their translated labels. */
export function assetText(source: keyof typeof english, ...values: (string | number)[]): string {
  const label = getUiTextLocale() === 'en' ? english[source] : source
  if (!values.length) return label
  return label.replace(/\{(\d+)\}/g, (_, index: string) => String(values[Number(index)]))
}

/** Translate only the display copy of a blocked plan. Resumption and comparison
 * use the original reason, even if the user switches languages during review. */
export function assetIssue(reason?: string): string {
  if (!reason || getUiTextLocale() !== 'en') return reason ?? ''
  const reference = /^请先核对参考卡「(.+)」的身份$/u.exec(reason)
  if (reference) return assetText('请先核对参考卡「{0}」的身份', reference[1])
  const missing = /^缺少来源资产：(.+)$/u.exec(reason)
  if (missing) return assetText('缺少来源资产：{0}', missing[1])
  const base = /^缺少底图「(.+)」，请先定稿或指定底图。$/u.exec(reason)
  if (base) return assetText('缺少底图「{0}」，请先定稿或指定底图。', base[1])
  return Object.prototype.hasOwnProperty.call(english, reason) ? english[reason as keyof typeof english] : reason
}
