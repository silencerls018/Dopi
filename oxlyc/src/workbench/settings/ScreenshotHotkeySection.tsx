import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconAlertTriangle, IconExternalLink } from '@tabler/icons-react'
import { cn } from '../../utils/cn'
import { DesignSwitch } from '../../design'
import { getDesktopBridge, type ScreenshotHotkeyStatus } from '../../desktop/bridge'

const ACCELERATORS = ['Alt+Shift+Q', 'Alt+Shift+S', 'Alt+Shift+A', 'CommandOrControl+Alt+Q']

type Action = { kind: 'load' | 'permission' } | { kind: 'save'; enabled: boolean; accelerator: string }
const errorKey = {
  load: 'settings.general.screenshotLoadFailed',
  save: 'settings.general.screenshotSaveFailed',
  permission: 'settings.general.screenshotOpenFailed',
}

function labelFor(accelerator: string, mac: boolean): string {
  const keys: Record<string, string> = mac
    ? { CommandOrControl: '⌘', Alt: '⌥', Shift: '⇧' }
    : { CommandOrControl: 'Ctrl' }
  return accelerator.split('+').map(key => keys[key] ?? key).join(mac ? '' : ' + ')
}

export function ScreenshotHotkeySection(): React.JSX.Element {
  const desktop = getDesktopBridge()
  const api = desktop?.screenshot
  const [status, setStatus] = React.useState<ScreenshotHotkeyStatus | null>(null)
  const [busy, setBusy] = React.useState(true)
  const [failed, setFailed] = React.useState<Action | null>(null)
  const request = React.useRef<symbol | null>(null)

  const run = React.useCallback(async (action: Action) => {
    const id = Symbol()
    request.current = id
    setBusy(true)
    setFailed(null)
    try {
      if (!api) throw new Error('Screenshot bridge unavailable')
      if (action.kind === 'permission') {
        if (!(await api.openPermissionSettings()).ok) throw new Error('System Settings unavailable')
      } else {
        const next = action.kind === 'save'
          ? await api.set({ enabled: action.enabled, accelerator: action.accelerator })
          : await api.get()
        if (!next) throw new Error('Missing screenshot settings')
        if (request.current === id) setStatus(next)
      }
    } catch {
      if (request.current === id) setFailed(action)
    } finally {
      if (request.current === id) setBusy(false)
    }
  }, [api])

  React.useEffect(() => {
    void run({ kind: 'load' })
    return () => { request.current = null }
  }, [run])

  return <ScreenshotHotkeyControls mac={desktop?.platform === 'darwin'} status={status} busy={busy} failed={failed} run={run} />
}

type ControlsProps = {
  mac: boolean
  status: ScreenshotHotkeyStatus | null
  busy: boolean
  failed: Action | null
  run: (action: Action) => void
}

export function ScreenshotHotkeyControls({ mac, status, busy, failed, run }: ControlsProps): React.JSX.Element {
  const { t } = useTranslation()
  const hint = React.useId()
  const needsPermission = mac && status?.enabled && status.screenAccess !== 'granted'
  const keyTaken = status?.enabled && !status.registered
  const warning = 'mt-3 flex flex-wrap items-center gap-2 rounded-oxlyc-sm bg-oxlyc-ink-05 px-2.5 py-2 text-caption leading-relaxed text-oxlyc-ink-80'
  const action = 'inline-flex items-center gap-1.5 rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-2.5 py-1.5 text-caption text-oxlyc-ink cursor-pointer hover:bg-oxlyc-ink-05 disabled:opacity-50'

  return (
    <div aria-busy={busy} data-screenshot-settings>
      <div className="mb-1.5 flex items-center justify-between gap-3">
        <span className="text-body-sm text-oxlyc-ink">{t('settings.general.screenshot')}</span>
        <DesignSwitch
          checked={status?.enabled ?? false}
          disabled={!status || busy}
          onChange={event => status && run({ kind: 'save', enabled: event.currentTarget.checked, accelerator: status.accelerator })}
          aria-label={t('settings.general.screenshot')}
          aria-describedby={hint}
        />
      </div>
      <div id={hint} className="text-caption leading-relaxed text-oxlyc-ink-60">{t('settings.general.screenshotHint')}</div>

      {status?.enabled && (
        <fieldset className="mt-3 min-w-0" disabled={busy}>
          <legend className="mb-1.5 text-caption text-oxlyc-ink-60">{t('settings.general.screenshotKey')}</legend>
          <div className="flex flex-wrap gap-2">
            {ACCELERATORS.map(option => (
              <button
                key={option}
                type="button"
                data-screenshot-accelerator={option}
                aria-pressed={option === status.accelerator}
                onClick={() => run({ kind: 'save', enabled: true, accelerator: option })}
                className={cn(
                  'max-w-full break-words rounded-oxlyc-sm border px-2.5 py-1.5 font-mono text-caption cursor-pointer',
                  'transition-colors duration-[var(--oxlyc-transition-fast)] disabled:opacity-50',
                  option === status.accelerator
                    ? 'border-oxlyc-accent bg-oxlyc-accent-soft text-oxlyc-accent'
                    : 'border-oxlyc-line bg-oxlyc-paper text-oxlyc-ink-80 hover:bg-oxlyc-ink-05',
                )}
              >
                {labelFor(option, mac)}
              </button>
            ))}
          </div>
        </fieldset>
      )}

      {keyTaken && <div data-screenshot-warning="taken" role="alert" className={warning}>
        <IconAlertTriangle size={14} stroke={1.8} aria-hidden />
        <span className="min-w-0 flex-1">{t('settings.general.screenshotKeyTaken')}</span>
        {!failed && <button type="button" className={action} disabled={busy}
          onClick={() => run({ kind: 'save', enabled: true, accelerator: status.accelerator })}>{t('common.retry')}</button>}
      </div>}

      {needsPermission && <div data-screenshot-warning="permission" role="alert" className={warning}>
        <IconAlertTriangle size={14} stroke={1.8} aria-hidden />
        <span className="min-w-0 flex-1">{t('settings.general.screenshotNeedsPermission')}</span>
        <button type="button" className={action} disabled={busy} onClick={() => run({ kind: 'permission' })}>
          <IconExternalLink size={13} stroke={1.7} aria-hidden /> {t('settings.general.screenshotOpenSettings')}
        </button>
      </div>}

      {failed && <div data-screenshot-warning={failed.kind} role="alert" className={warning}>
        <span className="min-w-0 flex-1 text-oxlyc-danger">{t(errorKey[failed.kind])}</span>
        <button type="button" className={action} disabled={busy} onClick={() => run(failed)}>{t('common.retry')}</button>
      </div>}
    </div>
  )
}
