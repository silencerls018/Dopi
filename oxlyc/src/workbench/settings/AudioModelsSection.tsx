import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconChevronDown, IconFolderOpen, IconPencil, IconWaveSine } from '@tabler/icons-react'
import { DesignButton } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import type { AudioModelAction, AudioModelInfo, ModelId } from '../../../electron/audio/cleanup/manageContract'
import './audioModelsSection.css'

function size(bytes: number) { return (bytes / 1_000_000).toFixed(1) + ' MB' }

export function AudioModelsSection() {
  const { t } = useTranslation()
  const api = getDesktopBridge()?.audio?.models
  const [info, setInfo] = React.useState<AudioModelInfo>()
  const [pending, setPending] = React.useState<AudioModelAction['type']>()
  const [confirm, setConfirm] = React.useState<ModelId>()
  const [error, setError] = React.useState('')
  const revision = React.useRef(0)
  const busy = Boolean(pending || info?.busy)
  const refresh = React.useCallback(async () => {
    if (!api) return
    const current = ++revision.current
    try {
      const data = await api({ type: 'info' })
      if (current === revision.current) setInfo(data)
    } catch {
      if (current === revision.current) setError(t('settings.file.audio.failed'))
    }
  }, [api, t])
  React.useEffect(() => {
    void refresh()
    window.addEventListener('focus', refresh)
    const timer = busy ? window.setInterval(refresh, 650) : undefined
    return () => { window.clearInterval(timer); window.removeEventListener('focus', refresh) }
  }, [refresh, busy])
  if (!api) return null
  const run = async (action: AudioModelAction) => {
    if (busy && action.type !== 'cancel') return
    setError('')
    setConfirm(undefined)
    if (action.type !== 'cancel') setPending(action.type)
    try {
      const data = await api(action)
      ++revision.current
      setInfo(data)
    } catch (e) {
      const message = e instanceof Error ? e.message.replace(/^Error invoking remote method .*?: Error: /, '') : ''
      setError(message || t('settings.file.audio.failed'))
    } finally {
      if (action.type !== 'cancel') setPending(undefined)
    }
  }

  const items = info?.items || []
  const total = items.reduce((sum, item) => sum + item.installed, 0)
  return <section className="settings-file audio-model-settings" data-audio-models="">
    <h2 className="settings-file__label"><IconWaveSine size={18} aria-hidden />{t('settings.file.audio.title')}
      {info && <span className="audio-model-settings__total">{size(total)}</span>}
    </h2>
    <p className="settings-file__hint">{t('settings.file.audio.hint')}</p>
    <div className="settings-file__row">
      <div className="settings-file__path" data-model-path="">{info?.root || t('settings.file.projectLocationLoading')}</div>
      <DesignButton type="button" variant="default" leftSection={<IconPencil size={16} />} disabled={busy || !info}
        onClick={() => void run({ type: 'choose' })}>{t('settings.file.audio.change')}</DesignButton>
      <DesignButton type="button" variant="default" leftSection={<IconFolderOpen size={16} />} disabled={busy || !info}
        onClick={() => void run({ type: 'open' })}>{t('settings.file.audio.reveal')}</DesignButton>
      {info?.custom && <DesignButton type="button" variant="subtle" disabled={busy}
        onClick={() => void run({ type: 'reset' })}>{t('settings.file.audio.reset')}</DesignButton>}
    </div>
    <p className="settings-file__hint">{info?.legacy && t('settings.file.audio.legacy')}{t('settings.file.audio.move')}</p>
    <details onToggle={event => { if (event.currentTarget.open) void refresh(); setConfirm(undefined) }}>
      <summary>
        <IconChevronDown size={15} aria-hidden />{t('settings.file.audio.manage')}
        <span>{t('settings.file.audio.summary', { count: items.filter(item => item.ready).length, total: items.length })}</span>
      </summary>
      {items.map(({ id, ready, bytes, installed }) => <div key={id} className="audio-model-settings__row" data-model-id={id}>
        <span className="audio-model-settings__name" data-ready={ready}>{t(`settings.file.audio.${id}`)}</span>
        <span className="audio-model-settings__size">{size(bytes)}</span>
        {info?.download?.id === id
          ? <><progress max={100} value={info.download.percent} aria-label={t(`settings.file.audio.${id}`)} />
            <button type="button" onClick={() => void run({ type: 'cancel' })}>{t('settings.file.audio.cancel')}</button></>
          : ready ? confirm === id
            ? <><button type="button" onClick={() => setConfirm(undefined)}>{t('settings.file.audio.cancel')}</button>
              <button type="button" disabled={busy} onClick={() => void run({ type: 'remove', id })}>{t('settings.file.audio.confirm')}</button>
              <small>{t('settings.file.audio.question')}</small></>
            : <button type="button" disabled={busy} onClick={() => setConfirm(id)}>{t('settings.file.audio.remove')}</button>
            : <button type="button" disabled={busy} onClick={() => void run({ type: 'download', id })}>
              {t(installed ? 'settings.file.audio.repair' : 'settings.file.audio.download')}</button>}
      </div>)}
    </details>
    {busy && !info?.download && <p role="status" className="settings-file__hint">
      {t(pending === 'choose' || pending === 'reset' ? 'settings.file.audio.moving' : 'settings.file.audio.busy')}</p>}
    {error && <p role="alert" className="settings-file__hint">{error}</p>}
  </section>
}
