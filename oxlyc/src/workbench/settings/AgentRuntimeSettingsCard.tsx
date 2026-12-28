import React from 'react'
import { useTranslation } from 'react-i18next'

export type AgentRuntimeDisplay = {
  status: 'loading' | 'ready' | 'unconfigured' | 'unavailable' | 'incompatible'
  version?: string
  model?: string
  issues: string[]
  features?: {
    sessionContinuity: boolean
    runSteer: boolean
    toolProgressEvents: boolean
    sessionChat: boolean
    browserControl: boolean
  }
}

/** Both runtime implementations retain the original Hermes settings layout. */
export function AgentRuntimeSettingsCard({ runtime, statusText, actions, children, portablePhase }: {
  runtime: AgentRuntimeDisplay
  statusText?: string
  actions: React.ReactNode
  children: React.ReactNode
  portablePhase?: string
}): React.JSX.Element {
  const { t } = useTranslation()
  const metadata = [statusText || t(`settings.ai.runtime.status.${runtime.status}`), runtime.model,
    runtime.version ? `v${runtime.version}` : undefined].filter(Boolean).join(' · ')
  return <section className="mb-6" aria-labelledby="settings-agent-runtime-title" data-portable-runtime={portablePhase}>
    <h3 id="settings-agent-runtime-title" className="mb-2 text-caption font-medium text-oxlyc-ink-60">{t('settings.ai.runtime.title')}</h3>
    <div className="rounded-oxlyc-sm border border-oxlyc-line px-3 py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 basis-56" data-runtime-metadata>
          <div className="flex items-center gap-2 text-body-sm text-oxlyc-ink">
            <span className={`size-2 shrink-0 rounded-full ${runtime.status === 'ready' ? 'bg-workbench-success' : runtime.status === 'loading' ? 'bg-oxlyc-ink-20' : 'bg-workbench-danger'}`} />
            {t('settings.ai.runtime.name')}
          </div>
          <div className="mt-1 break-words text-caption text-oxlyc-ink-40" role="status">{metadata}</div>
          {runtime.status !== 'ready' && runtime.status !== 'loading' && runtime.issues[0] ? <div className="mt-1 line-clamp-2 break-words text-micro text-workbench-danger">{runtime.issues[0]}</div> : null}
          {runtime.status === 'ready' && runtime.features ? <div className="mt-1 text-micro text-oxlyc-ink-40">
            {[
              runtime.features.sessionContinuity ? t('settings.ai.runtime.features.continuity') : null,
              runtime.features.runSteer ? t('settings.ai.runtime.features.steer') : null,
              runtime.features.toolProgressEvents ? t('settings.ai.runtime.features.progress') : null,
              runtime.features.browserControl ? t('settings.ai.runtime.features.browser') : null,
            ].filter(Boolean).join(' · ') || t('settings.ai.runtime.features.basic')}
          </div> : null}
        </div>
        <div className="ml-auto flex max-w-full shrink-0 flex-wrap items-center justify-end gap-2" data-runtime-actions>{actions}</div>
      </div>
      <div className="mt-2 text-micro leading-relaxed text-oxlyc-ink-40">{t('settings.ai.runtime.hint')}</div>
      {children}
    </div>
  </section>
}

export function AgentRuntimeSettingsButton({ primary, className = '', ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean }): React.JSX.Element {
  return <button {...props} type="button" className={`${primary
    ? 'rounded-oxlyc-sm bg-oxlyc-ink px-2.5 py-1.5 text-caption text-oxlyc-paper hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-35'
    : 'rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-2.5 py-1.5 text-caption text-oxlyc-ink-60 hover:bg-oxlyc-ink-05 disabled:cursor-not-allowed disabled:opacity-40'} ${className}`} />
}

export function AgentRuntimeUpdateChannel({ channel, busy, hint, onChange }: {
  channel: 'stable' | 'latest'
  busy: boolean
  hint?: string
  onChange?: (channel: 'stable' | 'latest') => void
}): React.JSX.Element {
  const { t } = useTranslation()
  return <>
    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
      <span className="text-micro text-oxlyc-ink-60">{t('settings.ai.runtime.update.channelLabel')}</span>
      <div className="inline-flex rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-ink-05 p-0.5" role="group" aria-label={t('settings.ai.runtime.update.channelLabel')}>
        {(['stable', 'latest'] as const).map(value => <button key={value} type="button" aria-pressed={channel === value}
          disabled={busy}
          onClick={() => { if (!busy) onChange?.(value) }}
          className={`rounded-[calc(var(--oxlyc-radius-sm)-2px)] px-2.5 py-1 text-micro transition-colors disabled:opacity-40 ${channel === value
            ? 'bg-oxlyc-paper text-oxlyc-ink shadow-oxlyc-sm' : 'text-oxlyc-ink-40 hover:text-oxlyc-ink'}`}>
          {t(`settings.ai.runtime.update.channel.${value}`)}
        </button>)}
      </div>
    </div>
    <div className="mb-2 text-micro leading-relaxed text-oxlyc-ink-40">
      {hint || t(`settings.ai.runtime.update.channelHint.${channel}`)}
    </div>
  </>
}
