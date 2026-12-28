import { chatText } from '../../../../electron/shared/canvasChatCopy'
import { IconCheck, IconInfinity, IconRotate2 } from '@tabler/icons-react'
import { nativeCanvasReasoning, reasoningEffortLabel, type NativeReasoningModel } from '../agent/nativeCanvasReasoning'
import { contextWindowLabel, type CanvasContextWindow } from '../../../../electron/shared/canvasContextWindow'
import { CanvasModelSettingsPopover } from './CanvasModelSettingsPopover'
import { CanvasContextWindowControl } from './CanvasContextWindowControl'

export function NativeCanvasReasoningControl({ model, value, disabled, onChange, onOpen, closeWhen, contextWindow, onContextWindowChange }: {
  model: NativeReasoningModel & { id: string; name: string; contextWindow?: CanvasContextWindow }; value?: string; disabled: boolean; onChange: (value: string) => void
  contextWindow?: number; onContextWindowChange?: (tokens?: number) => void
  onOpen?: () => void
  closeWhen?: boolean
}): React.JSX.Element | null {
  const { efforts, recommended } = nativeCanvasReasoning(model)
  const toggle = efforts.includes('enabled') && efforts.includes('disabled') && efforts.length === 2
  const invalid = !!value && !efforts.includes(value)
  const sizes = model.contextWindow?.options || []
  const showEffort = efforts.length > 1 || invalid
  const showSize = !!onContextWindowChange && (sizes.length > 1 || (contextWindow !== undefined && !sizes.includes(contextWindow)))
  if (!showEffort && !showSize) return null
  const levels = efforts.filter(level => level !== 'persistent')
  const heading = toggle ? chatText('深度思考', 'Deep thinking') : chatText('推理强度', 'Reasoning effort')
  const summary = [
    value && !invalid ? reasoningEffortLabel(value) : null,
    showSize && (contextWindow ? contextWindowLabel(contextWindow) : chatText('自动上下文', 'Auto context')),
  ].filter(Boolean).join(' · ')
  return <CanvasModelSettingsPopover modelId={model.id} name={model.name} summary={summary} disabled={disabled} onOpen={onOpen} closeWhen={closeWhen}>
    {showEffort && <section>
      <div className="canvas-assistant__reasoning-heading"><span>{heading}</span>
        {value === recommended && recommended && !efforts.includes('default') &&
          <small>{chatText('画布默认 · {1}', 'Canvas default · {1}', reasoningEffortLabel(recommended))}</small>}
        {value && value !== recommended && !efforts.includes('default') && efforts.length > 1 &&
          <button type="button" aria-label={chatText('恢复默认推理强度', 'Restore default reasoning effort')} disabled={disabled}
            onClick={() => onChange('')}><IconRotate2 size={13} />{chatText('恢复默认', 'Reset')}</button>}
      </div>
      {invalid && <p role="alert">{chatText('原档位已不可用，请重新选择。', 'Previous setting unavailable. Choose again.')}</p>}
      {!efforts.length && <button type="button" onClick={() => onChange('')}>{chatText('重置失效推理设置', 'Reset unavailable reasoning setting')}</button>}
      {levels.length > 0 && <div className="canvas-assistant__reasoning-levels" role="group" aria-label={heading}>
        {levels.map(effort => <button key={effort} type="button" aria-pressed={value === effort} disabled={disabled} title={effort}
          onClick={() => onChange(effort)}>{reasoningEffortLabel(effort)}</button>)}
      </div>}
      {efforts.includes('persistent') && <button className="canvas-assistant__persistent" type="button" disabled={disabled}
        aria-pressed={value === 'persistent'} onClick={() => onChange('persistent')}>
        <IconInfinity size={17} aria-hidden="true" />
        {reasoningEffortLabel('persistent')}
        <small>{chatText('适合长任务，可能增加用量', 'For longer tasks. May use more tokens.')}</small>
        <span aria-hidden="true">{value === 'persistent' && <IconCheck size={12} />}</span>
      </button>}
    </section>}
    <CanvasContextWindowControl metadata={model.contextWindow} value={contextWindow} disabled={disabled} onChange={onContextWindowChange} />
  </CanvasModelSettingsPopover>
}
