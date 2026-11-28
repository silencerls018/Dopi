import { uiText } from '../../../../../electron/i18n/uiText'
import { useTranslation } from 'react-i18next'
import { useEffect, useRef, useState } from 'react'
import { IconSquare } from '@tabler/icons-react'
import type { RuntimeBridge } from '../../../../../electron/comfyui/runtimeContract'

export default function ComfyuiStopButton({ runtime, baseUrl, disabled, action, refresh }: {
  runtime: RuntimeBridge; baseUrl: string; disabled: boolean;
  action: (fn: () => Promise<unknown>) => Promise<void>; refresh: () => Promise<void>;
}) {
  useTranslation()
  const [tasks, setTasks] = useState<{ running: number; queued: number } | null>(null)
  const confirmation = useRef<HTMLDivElement>(null), cancel = useRef<HTMLButtonElement>(null), trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (tasks && !disabled) cancel.current?.focus() }, [tasks, disabled])
  const stop = (confirmed = false) => void action(async () => {
    const result = await runtime.stop(baseUrl, confirmed)
    if (!result.stopped) { setTasks(result); return }
    setTasks(null)
    await refresh()
  })
  return <>
    <button ref={trigger} className="comfyui-setup__stop" type="button" disabled={disabled} onClick={() => stop()}><IconSquare size={14} />{uiText('stopService')}</button>
    {tasks && <div className="comfyui-setup__stop-overlay" onKeyDown={event => {
      event.stopPropagation()
      if (event.key === 'Escape' && !disabled) { setTasks(null); trigger.current?.focus() }
      if (event.key === 'Tab') {
        const buttons = [...confirmation.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
        event.preventDefault()
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
        buttons[(index + (event.shiftKey ? buttons.length - 1 : 1)) % buttons.length]?.focus()
      }
    }}>
      <div ref={confirmation} className="comfyui-setup__stop-confirm" role="alertdialog" aria-modal="true" aria-label={uiText('confirmStoppingComfyui')}>
        <h3>{uiText('thisServiceHasUnfinishedTasks')}</h3><p>{tasks.running} {uiText('running3')}{tasks.queued} {uiText('queuedStoppingInterruptsTasksOnThisServiceIncluding')}</p><small>{baseUrl}</small><small>{uiText('savedWorkflowsModelsAndOutputFilesArePreserved')}</small>
        <div className="comfyui-setup__row"><button ref={cancel} type="button" disabled={disabled} onClick={() => { setTasks(null); trigger.current?.focus() }}>{uiText('keepRunning')}</button><button className="comfyui-setup__stop" type="button" disabled={disabled} onClick={() => stop(true)}>{uiText('stopAndInterruptTasks')}</button></div>
      </div>
    </div>}
  </>
}
