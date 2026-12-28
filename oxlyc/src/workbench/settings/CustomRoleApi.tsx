import React from 'react'
import { IconExternalLink } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { ASTRA_MODEL } from '../../../electron/ai/astraPolicy'
import { OxlycSelect } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import type { RoleApiSettings, RoleApiType } from '../../desktop/roleApiTypes'
import { ROLE_API_PRESETS } from './roleApiPresets'

const inputClass = 'h-9 w-full min-w-0 rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-3 font-mono text-caption text-oxlyc-ink outline-none focus:border-oxlyc-accent'
const buttonClass = 'shrink-0 rounded-pill border border-oxlyc-line px-3 py-2 text-caption hover:bg-oxlyc-ink-05 disabled:opacity-50'

export function CustomRoleApi({ draft, update, allowLogin }: {
  draft: RoleApiSettings; update: (changes: Partial<RoleApiSettings>) => void; allowLogin: boolean
}): React.JSX.Element {
  const { t } = useTranslation()
  const { customApiType: apiType, customApiModel: model, customApiBaseUrl: baseUrl, customApiKey: apiKey } = draft
  const login = apiType === 'codex-login'
  const [pending, setPending] = React.useState<'test' | 'models'>()
  const [status, setStatus] = React.useState('')
  const [models, setModels] = React.useState<string[]>([])
  const listId = React.useId()
  const edit = (changes: Partial<RoleApiSettings>) => {
    setStatus('')
    if (changes.customApiModel === undefined || changes.customApiType) setModels([])
    // Credentials must never follow a preset or a manually edited endpoint.
    if (changes.customApiBaseUrl !== undefined && changes.customApiBaseUrl !== baseUrl && apiKey) {
      update({ ...changes, customApiKey: '', customApiKeyUnavailable: true })
    } else update(changes)
  }
  const check = async (action: 'test' | 'models') => {
    const bridge = getDesktopBridge()
    setPending(action)
    setStatus('')
    try {
      if (login) {
        if (!allowLogin) throw new Error(t('settings.roles.accountCompatibilityDisabled'))
        const result = await bridge?.roleProfiles?.codexLogin?.()
        if (!result?.ok) throw new Error(result?.error || t('settings.roles.connectionUntested'))
        setStatus(t('settings.roles.codexReady'))
      } else if (action === 'models') {
        if (!baseUrl.trim()) throw new Error(t('settings.roles.fetchModelsNeedsUrlKey'))
        const result = await bridge?.onboarding?.listModels({ providerKind: apiType, baseUrl, apiKey })
        const ids = [...new Set(result?.models?.map(value => value.trim()).filter(Boolean))]
        if (!result?.ok || !ids.length) throw new Error(result?.error || t('settings.roles.noModelsFound'))
        setModels(ids)
        setStatus(t('settings.roles.modelsFetchedHint', { count: ids.length }))
      } else {
        if (!apiKey.trim()) throw new Error(t('settings.roles.testNeedsKey'))
        const result = await bridge?.onboarding?.testConnection({ providerKind: apiType, baseUrl, apiKey, modelId: model || undefined })
        if (!result?.ok) throw new Error(result?.error || t('settings.roles.connectionUntested'))
        setStatus(t('settings.roles.connectionOk'))
      }
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error))
    } finally { setPending(undefined) }
  }

  return <fieldset className="grid min-w-0 gap-3 border-t border-oxlyc-line pt-3" disabled={!!pending}>
    <OxlycSelect ariaLabel={t('settings.roles.apiType')} value={apiType} options={[
      ...(allowLogin || login ? [{ value: 'codex-login', label: t('settings.roles.codexLogin'), disabled: !allowLogin }] : []),
      { value: 'openai-responses', label: 'OpenAI Responses' },
      { value: 'openai-compatible', label: 'OpenAI Compatible' },
      { value: 'anthropic', label: 'Anthropic' },
    ]} onChange={value => edit({ customApiType: value as RoleApiType, ...(value === 'codex-login' ? { customApiModel: ASTRA_MODEL } : {}) })} />
    {login ? <p className="text-caption text-oxlyc-ink-60">
      {t(allowLogin ? 'settings.roles.codexHint' : 'settings.roles.accountCompatibilityDisabled')}
    </p> : <>
      <details>
        <summary className="cursor-pointer text-caption text-oxlyc-ink-60">{t('settings.roles.presets')}</summary>
        <div className="mt-2 flex flex-wrap gap-2">
          {ROLE_API_PRESETS.map(preset => <span key={preset.id} className="inline-flex rounded-pill border border-oxlyc-line text-caption">
            <button type="button" className="py-1 pl-3" title={preset.baseUrl || preset.apiType}
              onClick={() => edit({ customApiType: preset.apiType, customApiBaseUrl: preset.baseUrl, customApiModel: preset.model })}>
              {t(preset.labelKey)}
            </button>
            <a href={preset.keyUrl} target="_blank" rel="noreferrer" className="grid place-items-center px-2"
              aria-label={t(preset.labelKey) + ' ' + t('settings.roles.getKey')}><IconExternalLink size={13} /></a>
          </span>)}
        </div>
      </details>
      <input value={baseUrl} onChange={event => edit({ customApiBaseUrl: event.target.value })}
        aria-label={t('settings.roles.apiBaseUrl')} placeholder={t('settings.roles.apiBaseUrl')} className={inputClass} />
      <input type="password" autoComplete="off" value={apiKey} onChange={event => edit({ customApiKey: event.target.value })}
        aria-label={t('settings.roles.apiKey')} placeholder={t('settings.roles.apiKey')} className={inputClass} />
      {draft.customApiKeyUnavailable && !apiKey && <p className="text-caption text-oxlyc-ink-60">{t('settings.roles.keyRequired')}</p>}
    </>}
    <div className="flex flex-wrap items-center gap-2">
      <input value={model} onChange={event => edit({ customApiModel: event.target.value })} list={models.length ? listId : undefined}
        aria-label={t('settings.roles.apiModel')} placeholder={t('settings.roles.apiModel')} className={inputClass + ' flex-1 basis-40'} />
      <datalist id={listId}>{models.map(id => <option key={id} value={id} />)}</datalist>
      {!login && <button type="button" className={buttonClass} onClick={() => void check('models')}>
        {t(pending === 'models' ? 'settings.roles.fetchingModels' : 'settings.roles.fetchModels')}
      </button>}
      <button type="button" className={buttonClass} disabled={login && !allowLogin} onClick={() => void check('test')}>
        {t(pending === 'test' ? 'settings.roles.testing' : login ? 'settings.roles.codexCheck' : 'settings.roles.testConnection')}
      </button>
    </div>
    {status && <span role="status" className="break-words text-caption">{status}</span>}
  </fieldset>
}
