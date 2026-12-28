import React from 'react'
import { useTranslation } from 'react-i18next'
import { DesignSwitch } from '../../design'
import { AuthorSupport } from '../../ui/support/AuthorSupport'
import { refreshNativeTextCompatibility, setNativeTextCompatibility, useNativeTextCompatibility } from './nativeTextCompatibility'

const LegacyNativeAccountSettings = React.lazy(() => import('./LegacyNativeAccountSettings').then(module => ({ default: module.LegacyNativeAccountSettings })))

export function NativeTextCompatibilitySettings({ onOpenRoles }: { onOpenRoles: () => void }): React.JSX.Element {
  const { t } = useTranslation()
  const state = useNativeTextCompatibility()
  const [open, setOpen] = React.useState(false)
  return <details className="canvas-agent-details" data-native-text-compatibility onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{t('settings.connections.compatibility.title')}</summary>
    <div className="mt-3">
      <label className="flex items-center justify-between gap-4 text-body-sm text-oxlyc-ink">
        <span>{t('settings.connections.compatibility.enable')}</span>
        <DesignSwitch checked={state.enabled} disabled={!state.loaded || state.busy} aria-label={t('settings.connections.compatibility.enable')}
          onChange={event => { void setNativeTextCompatibility(event.currentTarget.checked) }} />
      </label>
      <p className="mt-2 text-caption leading-relaxed text-oxlyc-ink-60">{t('settings.connections.compatibility.hint')}</p>
      <p className="mt-2 text-caption text-oxlyc-ink-60">{t(state.enabled ? 'settings.connections.compatibility.enabled' : 'settings.connections.compatibility.disabled')}</p>
      {state.error ? <p role="alert" className="mt-2 text-caption text-workbench-danger">{state.error}</p> : null}
      {state.warnings.map((warning, index) => <p key={index} role="status" className="mt-2 text-caption text-oxlyc-ink-60">{warning}</p>)}
      {state.error || state.warnings.length ? <AuthorSupport context="connection" className="mt-2" /> : null}
      {!state.loaded || state.error ? <button type="button" className="mt-2 text-caption text-oxlyc-accent" onClick={() => { void refreshNativeTextCompatibility(true) }}>{t('settings.connections.canvasAgents.refresh')}</button> : null}
      {open && state.enabled ? <React.Suspense fallback={<p className="mt-3 text-caption text-oxlyc-ink-60">{t('settings.connections.compatibility.loading')}</p>}>
        <LegacyNativeAccountSettings onOpenRoles={onOpenRoles} />
      </React.Suspense> : null}
    </div>
  </details>
}
