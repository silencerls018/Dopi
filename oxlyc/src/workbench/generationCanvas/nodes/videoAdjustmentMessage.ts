import i18n from '../../../i18n'
import type { VideoAdjustment } from './videoSettingTransfer'

/** A bulk change keeps one undo action, even if every node needs a different fallback. */
export function videoAdjustmentMessage(groups: VideoAdjustment[][]): string {
  const changed = groups.filter(group => group.length)
  if (!changed.length) return ''
  const key = 'generationCommon.parameters.videoAdjustment'
  const separator = i18n.t(key + '.separator')
  const name = (field: VideoAdjustment['field']) => i18n.t(key + '.' + field)
  if (changed.length > 1) {
    const fields = new Set(changed.flat().map(item => name(item.field)))
    return i18n.t(key + '.batch', { count: changed.length, changes: [...fields].join(separator) })
  }
  const changes = changed[0].map(({ field, from, to }) => {
    const display = (value?: string) => {
      if (!value) return i18n.t(key + '.automatic')
      if (value === 'auto') return i18n.t('generationCommon.parameters.auto')
      return field === 'duration' ? i18n.t(key + '.seconds', { value }) : value
    }
    return name(field) + ' ' + display(from) + ' → ' + display(to)
  })
  const summary = i18n.t(key + '.summary', { changes: changes.join(separator) })
  const pending = changed[0].some(item => item.field === 'aspect' && item.from !== 'auto')
  return pending ? summary + ' · ' + i18n.t(key + '.restore') : summary
}
