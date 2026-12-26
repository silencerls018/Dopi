import React from 'react'
import { IconFolderOpen, IconRefresh } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { supportsWindowsClientPath, WINDOWS_CLIENT_FILE_NAMES, type ClientPathAction, type ClientPathStatus, type NativeCanvasAgent } from '../../../electron/shared/nativeCanvas'
import { getDesktopBridge } from '../../desktop/bridge'
import { accountButton } from './accountStyles'
import { publishCanvasClientPath, setCanvasPathDialogOpen } from './canvasClientPathEvents'

const key = 'settings.connections.canvasAgents.clientPath.'
export type PathChanged = (path: ClientPathStatus) => void | Promise<void>

/** Only inspect the path here. Login, account checks and model discovery are separate user actions. */
export function CanvasClientPathControls({ client, disabled, onChanged, details, resolved, configured }: {
  client: NativeCanvasAgent; disabled?: boolean; onChanged?: PathChanged
  details?: boolean; resolved?: string; configured?: string
}) {
  const { t } = useTranslation()
  const [path, setPath] = React.useState<ClientPathStatus>()
  const [pending, setPending] = React.useState<ClientPathAction>()
  const [error, setError] = React.useState('')
  const api = getDesktopBridge()?.nativeCanvas
  if (!api?.clientPath || !supportsWindowsClientPath(client)) return null
  const run = async (action: ClientPathAction) => {
    if (pending || !api.clientPath) return
    setPending(action)
    setError('')
    if (action === 'choose') setCanvasPathDialogOpen(true)
    try {
      const result = await api.clientPath(client, action)
      if (result.cancelled) return
      setPath(result)
      if (action !== 'status') {
        publishCanvasClientPath(client, result, action !== 'refresh' || result.resolved !== (current || ''))
        await onChanged?.(result)
      }
    } catch (reason) {
      setError((reason instanceof Error ? reason.message : String(reason))
        .replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, '') || t(key + 'failed'))
    } finally {
      if (action === 'choose') setCanvasPathDialogOpen(false)
      setPending(undefined)
    }
  }
  const current = path?.resolved ?? resolved
  const manual = path?.configured ?? configured
  const busy = !!pending || disabled
  const hint = t(key + 'hint', { files: WINDOWS_CLIENT_FILE_NAMES[client].join(' / ') })
  const actions = <>
    {current && <p className="w-full break-all text-caption text-oxlyc-ink-60">{manual && manual !== current ? t(key + 'current', { path: current }) : current}</p>}
    {manual && manual !== current && <p className="w-full break-all text-caption text-oxlyc-ink-60">
      {t(key + 'configured', { path: manual })}
    </p>}
    <button type="button" data-client-path="refresh" className={accountButton} disabled={busy} onClick={() => void run('refresh')}>
      <IconRefresh size={14} stroke={1.5} className={pending === 'refresh' ? 'animate-spin motion-reduce:animate-none' : ''} aria-hidden="true" />
      {t(key + (pending === 'refresh' ? 'checking' : 'refresh'))}
    </button>
    <button type="button" data-client-path="choose" className={accountButton} disabled={busy} title={hint} onClick={() => void run('choose')}>
      <IconFolderOpen size={14} stroke={1.5} aria-hidden="true" />
      {t(key + (current ? 'change' : 'choose'))}
    </button>
    {manual && <button type="button" data-client-path="auto" className={accountButton} disabled={busy} onClick={() => void run('auto')}>
      {t(key + 'auto')}
    </button>}
    {error ? <p role="alert" className="w-full break-words text-caption text-workbench-danger">{error}</p>
      : path && !current && <p role="status" className="w-full break-words text-caption text-oxlyc-ink-60">{hint}</p>}
  </>
  return details ? <details className="canvas-agent-details" onToggle={event => { if (event.currentTarget.open) void run('status') }}>
    <summary>{t(key + 'location')}</summary>
    <div className="flex flex-wrap items-center gap-2">{actions}</div>
  </details> : actions
}
