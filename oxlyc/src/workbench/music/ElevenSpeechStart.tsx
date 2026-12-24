import React from 'react'
import { useTranslation } from 'react-i18next'
import { uiText } from '../../../electron/i18n/uiText'
import { notifyNativeMediaRefresh } from '../../config/modelCatalogCache'
import type { ModelOption } from '../../config/models'
import { getDesktopBridge } from '../../desktop/bridge'
import { activateSpeechChoice, listSpeechChoices, type SpeechChoice } from './elevenSpeechChoice'
import './elevenSpeechStart.css'

type Props = {
  intent: 'create' | 'switch'
  prepare: () => (option: ModelOption) => void
  onBusy?: (busy: boolean) => void
  disabled?: boolean
}

/** A catalog read is local. The model switch is saved only after the user picks the labelled action. */
export function ElevenSpeechStart({ intent, prepare, onBusy, disabled }: Props) {
  useTranslation()
  const [choices, setChoices] = React.useState<SpeechChoice[]>()
  const [selected, setSelected] = React.useState('')
  const [error, setError] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const running = React.useRef(false)
  const alive = React.useRef(false)
  const choice = choices?.find((item) => item.modelKey === selected) ?? choices?.[0]
  const reason = (e: unknown) => (e instanceof Error ? e.message : uiText('speechModelUnavailable'))
  React.useEffect(() => {
    let disposed = false
    alive.current = true
    void listSpeechChoices()
      .then((rows) => {
        if (!disposed) setChoices(rows)
      })
      .catch((e) => {
        if (!disposed) {
          setChoices([])
          setError(reason(e))
        }
      })
    return () => {
      disposed = true
      alive.current = false
    }
  }, [])

  async function submit() {
    if (running.current || disabled || !choices) return
    running.current = true
    setBusy(true)
    onBusy?.(true)
    setError('')
    try {
      if (!choice) {
        const refresh = getDesktopBridge()?.music?.refreshModels
        if (!refresh) throw new Error(uiText('speechModelUnavailable'))
        const result = await refresh()
        notifyNativeMediaRefresh()
        const rows = await listSpeechChoices()
        if (alive.current) {
          setChoices(rows)
          if (!rows.length) setError(result.message || uiText('speechModelUnavailable'))
        }
        return
      }
      const apply = prepare()
      const option = await activateSpeechChoice(choice)
      if (alive.current) apply(option)
    } catch (e) {
      if (alive.current) setError(reason(e))
      const next = await listSpeechChoices().catch(() => undefined)
      if (next && alive.current) setChoices(next)
    } finally {
      running.current = false
      if (alive.current) {
        setBusy(false)
        onBusy?.(false)
      }
    }
  }
  const action = !choice
    ? uiText('refreshModelsAndVoices')
    : intent === 'create'
      ? uiText(choice.enabled ? 'useCloneForSpeech' : 'enableAndUseClone')
      : uiText(choice.enabled ? 'switchToSpeech' : 'enableAndSwitchSpeech')
  return (
    <div className="eleven-speech-start" aria-busy={busy}>
      {!choices ? (
        <p role="status">{uiText('readingSpeechModels')}</p>
      ) : (
        <>
          {choice ? (
            <label>
              {uiText('speechModelChoice')}
              <select
                value={choice.modelKey}
                disabled={disabled || busy}
                onChange={(e) => {
                  setSelected(e.target.value)
                  setError('')
                }}
              >
                {choices.map((item) => (
                  <option key={item.modelKey} value={item.modelKey}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p>{uiText('speechModelUnavailable')}</p>
          )}
          {choice && <p>{intent === 'create' ? uiText('voiceDraftHint') : uiText('speechSwitchHint')}</p>}
          <button type="button" disabled={disabled || busy} onClick={() => void submit()}>
            {busy ? uiText('preparingSpeech') : action}
          </button>
          {error && <p role="alert">{error}</p>}
        </>
      )}
    </div>
  )
}
