import { IconRotate2 } from '@tabler/icons-react'
import { nativeCanvasReasoning, reasoningEffortLabel, type NativeReasoningModel } from '../agent/nativeCanvasReasoning'
import type { CanvasContextWindow } from '../../../../electron/shared/canvasContextWindow'
import { CanvasModelSettingsPopover } from './CanvasModelSettingsPopover'
import { CanvasContextWindowControl } from './CanvasContextWindowControl'

export function NativeCanvasReasoningControl({ model, value, disabled, onChange, onOpen, closeWhen, contextWindow, onContextWindowChange }: {
  model: NativeReasoningModel & { id: string; name: string; contextWindow?: CanvasContextWindow }; value?: string; disabled: boolean; onChange: (value: string) => void
  contextWindow?: number; onContextWindowChange?: (tokens?: number) => void
  onOpen?: () => void
  closeWhen?: boolean
}): JSX.Element | null {
  const { efforts, recommended } = nativeCanvasReasoning(model)
  const toggle = efforts.includes('enabled') && efforts.includes('disabled') && efforts.length === 2
  const selectedIndex = value ? efforts.indexOf(value) : -1
  const label = value && efforts.includes(value) ? reasoningEffortLabel(value) : value ? '需重选' : '默认'
  return <CanvasModelSettingsPopover modelId={model.id} name={model.name} summary={`推理：${label}`} disabled={disabled} onOpen={onOpen} closeWhen={closeWhen}>
    {efforts.length ? <>
      <div className="canvas-assistant__reasoning-heading"><span>{toggle ? '深度思考' : '推理强度'}</span>
        {recommended ? <button type="button" aria-label="恢复默认推理强度" title="恢复画布默认档位" disabled={disabled || value === recommended}
          onClick={() => onChange(recommended)}><IconRotate2 size={14} /></button> : null}<strong>{label}</strong></div>
      {!toggle && selectedIndex >= 0 ? <input type="range" aria-label="推理强度档位" aria-valuetext={label} min={0} max={efforts.length - 1} step={1}
        value={selectedIndex} disabled={disabled || efforts.length === 1} onChange={event => onChange(efforts[Number(event.target.value)])} /> : null}
      <div className="canvas-assistant__reasoning-levels">{efforts.map(effort => <button key={effort} type="button" aria-pressed={value === effort}
        disabled={disabled || (efforts.length === 1 && value === effort)} onClick={() => onChange(effort)}>{reasoningEffortLabel(effort)}</button>)}</div>
      <p>{toggle ? '本画布会记住此模型的选择。' : efforts.includes('default') ? '默认跟随本机模型配置；其余档位从低到高。记住本画布中此模型的选择。'
        : efforts.length === 1 ? `该模型仅支持${reasoningEffortLabel(efforts[0])}档。` : '档位越高，通常耗时越长。记住本画布中此模型的选择。'}</p>
    </> : <><p>当前连接未提供推理档位。</p>{value ? <button type="button" onClick={() => onChange('')}>重置失效推理设置</button> : null}</>}
    <CanvasContextWindowControl metadata={model.contextWindow} value={contextWindow} disabled={disabled} onChange={onContextWindowChange} />
  </CanvasModelSettingsPopover>
}
