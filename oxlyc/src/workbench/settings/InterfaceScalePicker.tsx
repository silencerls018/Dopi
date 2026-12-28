import React from 'react'
import { useTranslation } from 'react-i18next'
import type { InterfaceScale, InterfaceScaleState } from '../../../electron/shared/interfaceScale'
import { DesignModal, WorkbenchButton } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import { toast } from '../../ui/toast'
import { SettingsGroup } from './SettingsGroup'
import './interfaceScale.css'

type ScaleError = 'settings.interfaceScale.readFailed' | 'settings.interfaceScale.previewFailed' | 'settings.interfaceScale.saveFailed'

export function InterfaceScalePicker({ welcome = false }: { welcome?: boolean }): React.JSX.Element | null {
  const { t } = useTranslation()
  const api = getDesktopBridge()?.settings?.interfaceScale
  const group = React.useId()
  const [state, setState] = React.useState<InterfaceScaleState | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<ScaleError | null>(null)
  const [dismissed, setDismissed] = React.useState(false)

  React.useEffect(() => {
    if (!api || dismissed) return
    let active = true
    let changed = false
    const unsubscribe = api.onChange(next => {
      changed = true
      setState(next)
    })
    void api.get().then(initial => {
      if (active && !changed) setState(initial)
    }).catch(() => {
      if (active && !changed) setError('settings.interfaceScale.readFailed')
    })
    return () => {
      active = false
      unsubscribe()
    }
  }, [api, dismissed])

  if (!api || dismissed || (welcome && !state?.showWelcome)) return null
  const title = t('settings.interfaceScale.title')
  if (!state) return error ? <SettingsGroup title={title}>
    <p role="alert" className="text-body-sm text-oxlyc-danger">{t(error)}</p>
  </SettingsGroup> : null

  async function update(value: InterfaceScale, action: 'preview' | 'save' | 'skip') {
    if (!api || busy) return
    setBusy(true)
    setError(null)
    try {
      setState(await (action === 'preview' ? api.preview(value) : api.set(value)))
    } catch {
      if (action === 'skip') {
        // A read-only settings folder must not trap a new user in setup.
        await api.preview('system').catch(() => undefined)
        setDismissed(true)
        toast(t('settings.interfaceScale.saveFailed'), 'error')
      } else {
        setError(action === 'preview' ? 'settings.interfaceScale.previewFailed' : 'settings.interfaceScale.saveFailed')
      }
    } finally {
      setBusy(false)
    }
  }

  const options: InterfaceScale[] = ['system', ...state.choices]
  const picker = <div className="flex flex-col gap-3">
    <p className="text-body-sm leading-relaxed text-oxlyc-ink-60">
      {t(welcome ? 'settings.interfaceScale.preview' : 'settings.interfaceScale.hint')}
    </p>
    <div className="interface-scale-options" role="radiogroup" aria-label={title} aria-busy={busy}>
      {options.map(value => <label key={value}>
        <input type="radio" name={group} checked={state.value === value} data-interface-scale={value} aria-disabled={busy}
          data-autofocus={welcome && state.value === value ? true : undefined}
          onChange={() => void update(value, welcome ? 'preview' : 'save')} />
        {value === 'system' ? t('settings.interfaceScale.system', { percent: state.systemPercent }) : `${value}%`}
      </label>)}
    </div>
    {state.value !== 'system' && state.value !== state.appliedPercent && (
      <p role="status" className="text-caption text-oxlyc-ink-60">
        {t('settings.interfaceScale.adjusted', { percent: state.appliedPercent })}
      </p>
    )}
    {error && <p role="alert" className="text-body-sm text-oxlyc-danger">{t(error)}</p>}
  </div>

  if (!welcome) return <SettingsGroup title={title}><div data-interface-scale-settings>{picker}</div></SettingsGroup>
  const skip = () => {
    // The app's close confirmation takes precedence over setup when both receive Escape.
    if (!document.querySelector('[data-confirm-dialog]')) void update('system', 'skip')
  }
  return <DesignModal opened centered size={510} zIndex={9100} title={t('settings.interfaceScale.welcome')}
    onClose={skip} closeOnClickOutside={false} closeButtonProps={{ 'aria-label': t('common.close'), disabled: busy }}>
    <div className="oxlyc-confirm" data-interface-scale-welcome>
      {picker}
      <div className="oxlyc-confirm__actions">
        <WorkbenchButton className="oxlyc-feedback__button" data-interface-scale-skip disabled={busy} onClick={skip}>
          {t('settings.interfaceScale.skip')}
        </WorkbenchButton>
        <WorkbenchButton className="oxlyc-feedback__button oxlyc-feedback__button--primary"
          data-interface-scale-confirm disabled={busy} onClick={() => void update(state.value, 'save')}>
          {t('settings.interfaceScale.confirm')}
        </WorkbenchButton>
      </div>
    </div>
  </DesignModal>
}
