import { useTranslation } from 'react-i18next'
import { getDesktopBridge } from '../../desktop/bridge'
import { changeElevenConnection, readElevenConnection, useElevenConnection } from './useElevenConnection'

const actionClass = 'rounded-oxlyc-sm border border-oxlyc-line px-2.5 py-1 text-caption hover:border-oxlyc-accent disabled:opacity-50'
const hintClass = 'text-caption leading-relaxed text-oxlyc-ink-60'

export function ElevenConnectionPanel({ onChanged, disabled }: { onChanged: () => void; disabled?: boolean }) {
  const { t } = useTranslation()
  const { view, busy, error, message } = useElevenConnection()
  if (!getDesktopBridge()?.music?.elevenConnection) return null
  if (!view) return error ? <div role="alert" className="text-caption text-workbench-danger">
    {error} <button type="button" className="underline" onClick={() => void readElevenConnection()}>{t('settings.eleven.retry')}</button>
  </div> : <p role="status" className={hintClass}>{t('settings.eleven.checking')}</p>

  const locked = Boolean(disabled || busy)
  const active = view.enabled && (view.mode === 'cli' ? view.connected : view.hasApiKey)
  const showMethods = view.connected || view.mode === 'cli'
  return <div className="grid min-w-0 gap-2 rounded-oxlyc-sm bg-oxlyc-ink-05 p-3 text-body-sm">
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <span className="min-w-0 flex-1 break-words">
        {view.connected ? 'CLI · ' + (view.account || t('settings.eleven.linked')) : t('settings.eleven.title')}
      </span>
      {busy === 'login'
        ? <button type="button" className={actionClass} onClick={() => void changeElevenConnection('cancel', onChanged)}>{t('settings.eleven.cancel')}</button>
        : view.connected ? <>
          <button type="button" className={actionClass} disabled={locked} onClick={() => void changeElevenConnection('refresh', onChanged)}>{t('settings.eleven.refresh')}</button>
          <button type="button" className="text-caption text-oxlyc-ink-60 hover:text-workbench-danger disabled:opacity-50" title={t('settings.eleven.disconnectHint')}
            disabled={locked} onClick={() => void changeElevenConnection('disconnect', onChanged)}>{t('settings.eleven.disconnect')}</button>
        </> : <button type="button" className={actionClass + ' bg-oxlyc-ink text-oxlyc-paper'}
          disabled={locked} onClick={() => void changeElevenConnection('login', onChanged)}>{t('settings.eleven.login')}</button>}
    </div>
    {showMethods && <div className="flex flex-wrap items-center gap-2 text-caption" role="group" aria-label={t('settings.eleven.selected')}>
      <span className="text-oxlyc-ink-60">{t(active ? 'settings.eleven.active' : 'settings.eleven.selected')}</span>
      {(['cli', 'api'] as const).map(mode => {
        const selected = mode === view.mode
        if (!selected && !(mode === 'cli' ? view.connected : view.hasApiKey)) return null
        return <button key={mode} type="button" aria-pressed={selected} disabled={locked || selected}
          className={selected ? 'rounded-oxlyc-sm bg-oxlyc-accent-soft px-2.5 py-1 font-medium text-oxlyc-accent' : actionClass}
          onClick={() => void changeElevenConnection(mode, onChanged)}>
          {mode === 'cli' ? t('settings.eleven.title') : 'API Key'}
        </button>
      })}
    </div>}
    {busy ? <p className={hintClass} role="status">{t(busy === 'login' ? 'settings.eleven.preparing' : 'settings.eleven.pending')}</p>
      : <p className={hintClass}>
        {!view.connected && <>{t(view.installed ? 'settings.eleven.browser' : 'settings.eleven.install')} </>}
        {!view.enabled ? t('settings.eleven.disabled')
          : showMethods && !active ? t('settings.eleven.inactive')
          : view.connected ? t(view.hasApiKey ? 'settings.eleven.billing' : 'settings.eleven.cliOnly')
          : view.hasApiKey ? t('settings.eleven.keepKey') : null}
      </p>}
    {error && <p className="break-words text-caption text-workbench-danger" role="alert">{error}</p>}
    {message && <p className={hintClass} role="status">{message}</p>}
  </div>
}

export function ElevenConnectionBadge() {
  const { t } = useTranslation()
  const { view, busy } = useElevenConnection()
  if (!view || (view.mode === 'api' && !view.connected)) return null
  const cli = view.mode === 'cli'
  const active = view.enabled && (cli ? view.connected : view.hasApiKey)
  const method = cli ? t('settings.eleven.title') : 'API Key'
  return <div className={hintClass} role="status">
    {busy ? t('settings.eleven.pending') : t(active ? 'settings.eleven.badge' : 'settings.eleven.unavailable', { method })}
  </div>
}
