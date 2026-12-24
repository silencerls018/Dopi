import { uiText } from '../../../electron/i18n/uiText'
import { useTranslation } from 'react-i18next'
import React from 'react'
import { getDesktopBridge } from '../../desktop/bridge'
import { notifyNativeMediaRefresh } from '../../config/modelCatalogCache'
import { VoiceCloneForm } from './VoiceCloneForm'
import { ElevenLabsVoiceManager } from './ElevenLabsVoiceManager'

export function ElevenLabsControls({ onChanged, disabled = false }: { onChanged: () => void; disabled?: boolean }) {
  useTranslation()
  const [busy, setBusy] = React.useState(false)
  const [status, setStatus] = React.useState('')
  async function refresh() {
    const refreshModels = getDesktopBridge()?.music?.refreshModels
    if (!refreshModels) { setStatus('请重启桌面软件以启用模型刷新。'); return }
    setBusy(true)
    setStatus('正在读取官方模型、音乐版本和账号音色…')
    try {
      const result = await refreshModels()
      setStatus(result.message)
      notifyNativeMediaRefresh()
      onChanged()
    } catch (error) { setStatus(error instanceof Error ? error.message : '刷新失败，请重试。') }
    finally { setBusy(false) }
  }
  return <fieldset disabled={disabled || busy} className="grid gap-3 border-0 p-0">
    <button type="button" className="justify-self-start rounded-oxlyc border border-oxlyc-line px-3 py-2 text-body-sm" onClick={() => void refresh()}>{uiText('refreshModelsAndVoices')}</button>
    <p className="text-caption text-oxlyc-ink-60">{uiText('refreshReadsSupportedModelsAndAccountVoicesWhile')}</p>
    <ElevenLabsVoiceManager disabled={disabled || busy} />
    <details className="text-body-sm">
      <summary className="cursor-pointer">{uiText('uploadSamplesToCreateAClonedVoice')}</summary>
      <div className="mt-3 grid gap-3">
        <VoiceCloneForm onCreated={onChanged} />
      </div>
    </details>
    <p role="status" className="text-caption text-oxlyc-ink-60">{status}</p>
    {/ElevenLabs HTTP (401|403)\b/.test(status) &&
      <a className="text-caption underline" href="https://elevenlabs.io/app/developers/api-keys" target="_blank" rel="noreferrer">{uiText('elevenEditPermissions')}</a>}
  </fieldset>
}
