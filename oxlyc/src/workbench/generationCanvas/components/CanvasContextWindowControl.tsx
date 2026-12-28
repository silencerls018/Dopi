import { chatText } from '../../../../electron/shared/canvasChatCopy'
import { contextWindowLabel, type CanvasContextWindow } from '../../../../electron/shared/canvasContextWindow'

export function CanvasContextWindowControl({ metadata, value, disabled, onChange }: {
  metadata?: CanvasContextWindow; value?: number; disabled?: boolean; onChange?: (tokens?: number) => void
}): React.JSX.Element | null {
  const options = metadata?.options || []
  const invalid = value !== undefined && !options.includes(value)
  const title = chatText('上下文窗口', 'Context window')
  if (!onChange || (options.length < 2 && !invalid)) {
    const limit = options[0] ?? metadata?.maxTokens
    return limit ? <section className="canvas-assistant__fixed-context"><span>{title}</span>
      <span>{chatText('上限 {1}', 'Up to {1}', contextWindowLabel(limit))}</span></section> : null
  }
  return <section className="canvas-assistant__context-window">
    <label>{title}<select aria-label={title} value={value ?? ''} disabled={disabled}
      onChange={event => onChange(event.target.value ? Number(event.target.value) : undefined)}>
      <option value="">{chatText('自动', 'Auto')}{metadata?.defaultTokens ? ` · ${contextWindowLabel(metadata.defaultTokens)}` : ''}</option>
      {options.map(tokens => <option key={tokens} value={tokens}>{contextWindowLabel(tokens)}</option>)}
      {invalid ? <option disabled value={value}>{chatText('已失效 · ', 'Unavailable · ')}{contextWindowLabel(value)}</option> : null}
    </select></label>
    {invalid ? <p role="alert">{chatText('原档位已不可用，请重选或恢复自动。', 'Choose another size or return to Auto.')}</p>
      : <p>{chatText('上下文越长，耗时和用量可能越多。', 'Longer contexts may increase time and usage.')}</p>}
  </section>
}
