import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconDownload, IconKey, IconQrcode } from '@tabler/icons-react'
import { QRCodeSVG } from 'qrcode.react'
import type { PromptSyncSetupAction, PromptSyncSetupStatus } from '../../../electron/shared/promptSyncSetup'
import { promptSyncQr, updatePromptSyncSetup } from '../api/promptLibraryApi'

const button = 'prompt-library-action inline-flex h-8 shrink-0 items-center justify-center gap-1.5 px-2.5 text-caption disabled:opacity-40'
const field = 'h-8 w-full rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-2 text-caption text-oxlyc-ink'

type Props = {
  remote: string; disabled: boolean
  onBusy: (busy: boolean) => void; onGit: (installed: boolean) => void; onUpdated: () => void
}

export function PromptSyncAccess({ remote, disabled, onBusy, onGit, onUpdated }: Props) {
  const { t } = useTranslation()
  const [status, setStatus] = React.useState<PromptSyncSetupStatus>()
  const [form, setForm] = React.useState(false)
  const isCnb = new URL(remote).host === 'cnb.cool'
  const [username, setUsername] = React.useState(isCnb ? 'cnb' : '')
  const [token, setToken] = React.useState('')
  const [working, setWorking] = React.useState('')
  const [message, setMessage] = React.useState('')
  const [error, setError] = React.useState('')
  const pending = React.useRef(false)
  const sequence = React.useRef(0)
  const qrSession = React.useRef<string | null>(null)
  const [qrUrl, setQrUrl] = React.useState('')

  React.useEffect(() => () => {
    const id = qrSession.current
    qrSession.current = null
    if (id) { onBusy(false); void promptSyncQr({ kind: 'cancel', remote, id }).catch(() => {}) }
  }, [remote, onBusy])

  async function scan() {
    if (disabled || pending.current) return
    const id = crypto.randomUUID()
    qrSession.current = id; pending.current = true; sequence.current++
    setWorking('qr'); setForm(false); setToken(''); setError(''); setMessage(''); onBusy(true)
    try {
      let result = await promptSyncQr({ kind: 'start', remote, id })
      if (qrSession.current !== id) return
      if (!result.url) throw new Error(t('libraries.prompt.sync.qrFailed'))
      setQrUrl(result.url)
      while (qrSession.current === id) {
        const delay = Math.max(250, result.retryInMs ?? 1500)
        await new Promise(resolve => window.setTimeout(resolve, delay))
        if (qrSession.current !== id) return
        result = await promptSyncQr({ kind: 'poll', remote, id })
        if (result.state === 'complete') {
          const next = await updatePromptSyncSetup({ kind: 'status', remote })
          if (qrSession.current === id) { setStatus(next); onGit(next.gitInstalled); onUpdated() }
          break
        }
      }
    } catch (cause) {
      if (qrSession.current === id) setError(cause instanceof Error ? cause.message : t('libraries.prompt.sync.qrFailed'))
    } finally {
      if (qrSession.current === id) {
        qrSession.current = null; pending.current = false
        setQrUrl(''); setWorking(''); onBusy(false)
      }
    }
  }

  async function cancelScan() {
    const id = qrSession.current
    if (!id) return
    qrSession.current = null
    try { await promptSyncQr({ kind: 'cancel', remote, id }) }
    catch (cause) { setError(cause instanceof Error ? cause.message : t('libraries.prompt.sync.qrFailed')) }
    finally { pending.current = false; setQrUrl(''); setWorking(''); onBusy(false); void readStatus() }
  }

  const readStatus = React.useCallback(async () => {
    if (pending.current) return
    const id = ++sequence.current
    try {
      const next = await updatePromptSyncSetup({ kind: 'status', remote })
      if (id !== sequence.current) return
      setStatus(next); onGit(next.gitInstalled)
      if (next.gitInstalled) setMessage(current => current === 'downloadOpened' ? '' : current)
    } catch (cause) {
      if (id === sequence.current) setError(cause instanceof Error ? cause.message : String(cause))
    }
  }, [remote, onGit])

  React.useEffect(() => {
    // Invalidate every outstanding request, including later focus refreshes.
    const invalidate = () => { sequence.current += 1 }
    void readStatus()
    window.addEventListener('focus', readStatus)
    return () => { invalidate(); window.removeEventListener('focus', readStatus) }
  }, [readStatus])

  async function act(action: PromptSyncSetupAction) {
    if (disabled || pending.current) return
    const id = ++sequence.current
    pending.current = true; setWorking(action.kind); onBusy(true); setError(''); setMessage('')
    try {
      const next = await updatePromptSyncSetup(action)
      if (id !== sequence.current) return
      setStatus(next); onGit(next.gitInstalled); onUpdated()
      setForm(false); setToken('')
      setMessage(next.downloadOpened ? 'downloadOpened' : action.kind === 'logout' ? 'loggedOut' : '')
    } catch (cause) {
      if (id === sequence.current) setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      pending.current = false
      if (id === sequence.current) { setWorking(''); onBusy(false) }
    }
  }

  const locked = disabled || !!working
  return <>
    {status && <div className="flex flex-wrap items-center gap-1.5 text-micro text-oxlyc-ink-60">
      {!status.gitInstalled && <>
        <span>{t('libraries.prompt.sync.missingGit')}</span>
        <button type="button" className={button} disabled={locked} onClick={() => void act({ kind: 'install', remote })}>
          <IconDownload size={14} />{t(working === 'install' ? 'libraries.prompt.sync.installingGit' : 'libraries.prompt.sync.install')}
        </button>
      </>}
      {status.username ? <>
        <span>{t(status.readOnly ? 'libraries.prompt.sync.readAccess' : 'libraries.prompt.sync.signedIn', { username: status.username })}</span>
        <button type="button" className={button} disabled={locked} onClick={() => void act({ kind: 'logout', remote })}>
          {t('libraries.prompt.sync.logout')}
        </button>
      </> : status.gitInstalled && working !== 'qr' && <>
        {status.qrExpired && <span>{t('libraries.prompt.sync.qrExpired')}</span>}
        {isCnb && <button type="button" className={button} disabled={locked} onClick={() => void scan()}>
          <IconQrcode size={14} />{t('libraries.prompt.sync.scan')}
        </button>}
        {!form && <button type="button" className={button} disabled={locked}
        onClick={() => { setForm(true); setMessage(''); setError('') }}>
        <IconKey size={14} />{t('libraries.prompt.sync.login')}
      </button>}</>}
    </div>}
    {working === 'qr' && <div className="flex flex-col items-center gap-2 rounded-oxlyc border border-oxlyc-line p-2">
      {qrUrl && <QRCodeSVG value={qrUrl} size={176} marginSize={4} className="max-w-full h-auto"
        title={t('libraries.prompt.sync.scan')} />}
      <span role="status" className="text-caption">{t(qrUrl ? 'libraries.prompt.sync.scanHint' : 'libraries.prompt.sync.preparingQr')}</span>
      <div className="flex items-center gap-2">
        {qrUrl && <a href={qrUrl} target="_blank" rel="noreferrer" className="text-caption underline">{t('libraries.prompt.sync.openCnb')}</a>}
        <button type="button" className={button} onClick={() => void cancelScan()}>{t('libraries.prompt.sync.cancelLogin')}</button>
      </div>
    </div>}
    {form && <form className="flex min-w-0 flex-col gap-1.5 rounded-oxlyc border border-oxlyc-line p-2"
      onSubmit={event => { event.preventDefault(); void act({ kind: 'login', remote, username, token }) }}>
      <label className="text-micro">{t('libraries.prompt.sync.username')}
        <input className={field} value={username} required disabled={locked} readOnly={isCnb}
          autoComplete="username" onChange={event => setUsername(event.target.value)} />
      </label>
      <label className="text-micro">{t('libraries.prompt.sync.token')}
        <input className={field} type="password" value={token} required disabled={locked}
          autoComplete="off" spellCheck={false} onChange={event => setToken(event.target.value)} />
      </label>
      <div className="text-micro text-oxlyc-ink-60">{t(isCnb ? 'libraries.prompt.sync.cnbTokenHint' : 'libraries.prompt.sync.tokenHint')} {isCnb &&
        <a className="underline" href="https://cnb.cool/profile/token" target="_blank" rel="noreferrer">{t('libraries.prompt.sync.cnbToken')}</a>}</div>
      <div className="flex flex-wrap gap-1.5">
        <button className={button} type="submit" disabled={locked || !username.trim() || !token.trim()}>{t(working === 'login' ? 'libraries.prompt.sync.signingIn' : 'libraries.prompt.sync.login')}</button>
        <button className={button} type="button" disabled={locked} onClick={() => { setForm(false); setToken(''); setError('') }}>{t('libraries.prompt.sync.cancelLogin')}</button>
      </div>
    </form>}
    {message && <span role="status" className="text-micro text-oxlyc-ink-60">{t('libraries.prompt.sync.' + message)}</span>}
    {error && <span role="alert" className="text-micro text-workbench-danger">{error}</span>}
  </>
}
