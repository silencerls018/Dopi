import { contextWindowLabel, type CanvasContextWindow } from '../../../../electron/shared/canvasContextWindow'

export function CanvasContextWindowControl({ metadata, value, disabled, onChange, note }: {
  metadata?: CanvasContextWindow; value?: number; disabled?: boolean; onChange?: (tokens?: number) => void; note?: string
}): JSX.Element {
  const options = metadata?.options || []
  const invalid = value !== undefined && !options.includes(value)
  return <div className="canvas-assistant__context-window">
    <label>上下文窗口<select aria-label="上下文窗口" value={value ?? ''} disabled={disabled || !onChange || (options.length < 2 && value === undefined)}
      onChange={event => onChange?.(event.target.value ? Number(event.target.value) : undefined)}>
      <option value="">自动{metadata?.defaultTokens ? ` · ${contextWindowLabel(metadata.defaultTokens)}` : ' · 原生默认'}</option>
      {options.map(tokens => <option key={tokens} value={tokens}>{contextWindowLabel(tokens)}</option>)}
      {invalid ? <option value={value}>原档位已不可用 · {contextWindowLabel(value)}</option> : null}
    </select></label>
    <p>{invalid ? '请重新选择或恢复自动；不会静默替换已选档位。' : options.length > 1
      ? '只列出此模型实际提供的档位；更长的上下文可能增加耗时和用量。'
      : options.length === 1 || metadata?.maxTokens ? `当前容量：${contextWindowLabel(options[0] || metadata!.maxTokens!)}。此连接未提供多个可选档位。`
      : note || '由原生程序管理，当前连接未提供可选档位。'}</p>
  </div>
}
