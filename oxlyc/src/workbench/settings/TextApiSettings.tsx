import React from 'react'
import { useTranslation } from 'react-i18next'
import { OxlycSelect } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import type { TextApiRef, TextApiDefault, TextApiSelection } from '../../../electron/catalog/textApiSelectionContract'
import { textApiId, useTextApis } from './textApiState'
import { isLegacyNativeTextVendor } from '../../../electron/shared/legacyNativeTextBridge'
import { useNativeTextCompatibility } from './nativeTextCompatibility'

export function TextApiPicker({ data, value, onChange, disabled = false }: {
  data: TextApiSelection | null; value: TextApiRef | null; onChange: (ref: TextApiRef) => void; disabled?: boolean
}): React.JSX.Element {
  const { t } = useTranslation()
  const compatibility = useNativeTextCompatibility()
  const options = (data?.choices || []).filter(item => compatibility.enabled || !isLegacyNativeTextVendor(item.vendorKey)).map(item => ({
    value: textApiId(item), label: item.label, disabled: !item.available,
    trailing: item.reason === 'compatibility-disabled' ? t('settings.connections.canvasAgents.compatibilityDisabledTextApi') : item.reason ? t(`settings.textApi.reason.${item.reason}`) : undefined,
  }))
  if (value && !options.some(item => item.value === textApiId(value))) {
    options.push({ value: textApiId(value), label: data?.choices.find(item => textApiId(item) === textApiId(value))?.label || `${value.vendorKey} · ${value.modelKey}`, disabled: true,
      trailing: t(isLegacyNativeTextVendor(value.vendorKey) ? 'settings.connections.canvasAgents.compatibilityDisabledTextApi' : 'settings.textApi.missing') })
  }
  return <OxlycSelect ariaLabel={t('settings.textApi.choose')} value={textApiId(value)} options={options}
    placeholder={t('settings.textApi.choose')} searchable triggerMaxWidth={440} disabled={disabled || !data}
    onChange={id => { const choice = data?.choices.find(item => textApiId(item) === id); if (choice?.available && (compatibility.enabled || !isLegacyNativeTextVendor(choice.vendorKey))) onChange({ vendorKey: choice.vendorKey, modelKey: choice.modelKey }) }} />
}

export function GeneralTextApiSettings({ compact = false }: { compact?: boolean } = {}): React.JSX.Element {
  const { t } = useTranslation()
  const { data, error, refresh } = useTextApis()
  const compatibility = useNativeTextCompatibility()
  const retired = !compatibility.enabled && isLegacyNativeTextVendor((data?.selected || data?.effective)?.vendorKey)
  const [saving, setSaving] = React.useState(false)
  const [message, setMessage] = React.useState('')
  const save = async (ref: TextApiDefault) => {
    setSaving(true); setMessage('')
    try {
      const write = getDesktopBridge()?.roleProfiles?.setDefaultTextApi
      if (!write) throw new Error(t('settings.textApi.unavailable'))
      const result = await write(ref)
      await refresh()
      window.dispatchEvent(new CustomEvent('oxlyc-model-catalog-changed'))
      setMessage(result.botSync?.errors.length ? t('settings.textApi.syncPartial', { errors: result.botSync.errors.join('；') }) : t('settings.textApi.saved'))
    } catch (caught) { setMessage(caught instanceof Error ? caught.message : String(caught)) }
    finally { setSaving(false) }
  }
  const reasoning = data?.reasoning
  const effortName = (value: string) => value === 'default' ? t('settings.textApi.accounts.reasoningAuto')
    : t(`settings.textApi.accounts.effortLevels.${value}`, { defaultValue: value })
  const effortOptions: Array<{ value: string; label: string; disabled: boolean }> = (reasoning?.options || ['default']).map(value => ({ value, label: effortName(value), disabled: false }))
  if (reasoning && !effortOptions.some(row => row.value === reasoning.selected)) effortOptions.push({ value: reasoning.selected, label: `${effortName(reasoning.selected)} · ${t('settings.textApi.accounts.reasoningUnavailable')}`, disabled: true })
  return <section className={compact ? 'connection-default' : 'mb-6 rounded-oxlyc border border-oxlyc-line p-4'} aria-labelledby="general-text-api-title">
    <div className="connection-default-row"><div>
    <h3 id="general-text-api-title" className="mb-2 text-body-sm font-medium text-oxlyc-ink">{t(compact ? 'settings.connections.default' : 'settings.textApi.title')}</h3>
    {compact ? <p className="text-caption text-oxlyc-ink-60">{t('settings.connections.defaultHint')}</p> : null}
    </div>
    <TextApiPicker data={data} value={data?.selected || data?.effective || null} onChange={ref => { void save(ref) }} disabled={saving} />
    {!retired && !reasoning?.managedByAccount ? <div className="flex shrink-0 items-center gap-2" data-global-bot-reasoning>
      <span className="text-caption text-oxlyc-ink-60">{t('settings.textApi.accounts.reasoning')}</span>
      <OxlycSelect ariaLabel={t('settings.textApi.globalReasoning')} value={reasoning?.selected || 'default'} options={effortOptions}
        disabled={saving || !data?.effective || !reasoning || reasoning.state !== 'available'} triggerMaxWidth={180}
        onChange={reasoningEffort => { if (data?.effective) void save({ ...data.effective, reasoningEffort }) }} />
    </div> : null}
    <button type="button" disabled={saving || !data?.effective || retired} onClick={() => { if (data?.effective && !retired) void save(data.effective) }}
      className="shrink-0 rounded px-2 py-1 text-caption text-oxlyc-accent disabled:opacity-50">{t(saving ? 'settings.textApi.syncing' : 'settings.textApi.syncAll')}</button>
    </div>
    {retired ? <p className="mt-2 text-caption text-oxlyc-ink-60">{t('settings.connections.canvasAgents.compatibilityDisabledTextApi')}</p>
      : reasoning ? <p className="mt-2 text-caption text-oxlyc-ink-60">{t(reasoning.managedByAccount ? 'settings.textApi.accountReasoningHint' : `settings.textApi.reasoningState.${reasoning.state}`)}{reasoning.actualModel ? ` · ${reasoning.actualModel}` : ''}</p> : null}
    {!compact ? <p className="mt-2 text-caption text-oxlyc-ink-60">{t('settings.textApi.hint')}</p> : null}
    {data && !data.effective && !retired ? <p className={`mt-1 text-caption ${!data.selected && data.choices.some(item => item.available) ? 'text-oxlyc-ink-60' : 'text-workbench-danger'}`}>
      {t(data.selected ? 'settings.textApi.invalidDefault' : data.choices.some(item => item.available) ? 'settings.textApi.chooseDefault' : 'settings.textApi.empty')}
    </p> : null}
    <div role="status" className="mt-1 text-caption text-oxlyc-ink-60">{error || message}</div>
  </section>
}

export function GeneralTextApiSummary({ data }: { data: TextApiSelection | null }): React.JSX.Element {
  const { t } = useTranslation()
  const compatibility = useNativeTextCompatibility()
  if (!compatibility.enabled && isLegacyNativeTextVendor((data?.selected || data?.effective)?.vendorKey)) return <p className="mt-2 text-caption text-oxlyc-ink-60">{t('settings.connections.canvasAgents.compatibilityDisabledTextApi')}</p>
  const effective = data?.choices.find(item => textApiId(item) === textApiId(data.effective))
  const selected = data?.choices.find(item => textApiId(item) === textApiId(data.selected))
  if (data?.selected && !data.effective) return <p className="mt-2 text-caption text-workbench-danger">
    {selected?.label || `${data.selected.vendorKey} · ${data.selected.modelKey}`}：{t('settings.textApi.invalidDefault')}
  </p>
  return <p className="mt-2 text-caption text-oxlyc-ink-60">{effective ? t('settings.textApi.current', { name: effective.label }) : t(data?.choices.some(item => item.available) ? 'settings.textApi.chooseDefault' : 'settings.textApi.empty')}</p>
}
