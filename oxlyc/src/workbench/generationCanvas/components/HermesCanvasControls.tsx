import { useTranslation } from 'react-i18next'
import { CanvasSelectedSkill, CanvasSkillPicker } from './CanvasSkillPicker'
import type { NativeCanvasSkill } from '../agent/nativeCanvasClient'
import { reasoningEffortLabel } from '../agent/nativeCanvasReasoning'
import type { TextApiDefault } from '../../../../electron/catalog/textApiSelectionContract'
import type { useHermesCanvasModel } from './useHermesCanvasModel'
import { CanvasModelSettingsPopover } from './CanvasModelSettingsPopover'
import { CanvasContextWindowControl } from './CanvasContextWindowControl'

export function HermesCanvasControls({ options, preferred, onChange, onAddFiles, disabled, skills, skillId, skillError, importing, onSkillChange, onFocusInput, onDeleteSkill, onRenameSkill, deleting }: {
  options: ReturnType<typeof useHermesCanvasModel>; preferred?: TextApiDefault
  onChange: (value: TextApiDefault) => void; onAddFiles: () => void; disabled: boolean
  skills: NativeCanvasSkill[]; skillId: string; skillError: string; importing: boolean
  onSkillChange: (id: string) => void; onFocusInput: () => void
  onDeleteSkill: (id: string) => void; onRenameSkill: (id: string, displayName: string) => Promise<void>; deleting?: string
}): JSX.Element {
  const { t } = useTranslation()
  const { data, choice, loading, error } = options
  const value = choice || preferred
  const id = (ref?: { vendorKey: string; modelKey: string } | null) => ref ? JSON.stringify([ref.vendorKey, ref.modelKey]) : ''
  const availableModels = data?.choices.filter(row => row.available) || []
  const selectedModel = availableModels.find(row => id(row) === id(value))
  const skillDisabled = disabled || importing || !!deleting
  return <div className="canvas-assistant__native-controls">
    {error || (data && !choice) ? <p className="canvas-assistant__native-error" role="alert">{error || t('generationCommon.workspace.chooseChatModel')}</p> : null}
    {skillError ? <p className="canvas-assistant__native-error" role="alert">{skillError}</p> : null}
    <CanvasSelectedSkill skills={skills} skillId={skillId} disabled={skillDisabled} onSkillChange={onSkillChange} />
    <div className="canvas-assistant__native-toolbar">
      <CanvasSkillPicker skills={skills} skillId={skillId} disabled={skillDisabled} onSkillChange={onSkillChange} onAddFiles={onAddFiles} onFocusInput={onFocusInput} onDeleteSkill={onDeleteSkill} onRenameSkill={onRenameSkill} />
      <div className="canvas-assistant__model">
        <select aria-label="Hermes 对话模型" value={id(selectedModel)} disabled={disabled || loading || !availableModels.length}
          onChange={event => { const item = data?.choices.find(row => id(row) === event.target.value); if (item?.available) onChange({ vendorKey: item.vendorKey, modelKey: item.modelKey, reasoningEffort: 'default' }) }}>
          {!selectedModel ? <option value="" disabled hidden>{loading ? '读取模型…' : availableModels.length ? '请选择可用模型' : '暂无可用模型'}</option> : null}
          {availableModels.map(row => <option key={id(row)} value={id(row)}>{row.label}</option>)}
        </select>
        <CanvasModelSettingsPopover modelId={id(value)} name={data?.choices.find(row => id(row) === id(value))?.label || t('generationCommon.workspace.chatModel')} disabled={disabled || loading || !choice}>
        <label className="canvas-assistant__hermes-reasoning">推理强度<select aria-label="Hermes 推理强度" title="本画布下一条消息的推理强度" value={value?.reasoningEffort || data?.reasoning?.selected || 'default'}
          disabled={disabled || loading || !choice || !!data?.reasoning?.managedByAccount
            || (data?.reasoning?.state !== 'available' && (!value?.reasoningEffort || !!data?.reasoning?.options.includes(value.reasoningEffort)))}
          onChange={event => { if (choice) onChange({ ...choice, reasoningEffort: event.target.value }) }}>
          {data?.reasoning?.managedByAccount ? <option value={value?.reasoningEffort || 'default'}>账号档位 · {reasoningEffortLabel(value?.reasoningEffort || 'default')}</option>
            : (data?.reasoning?.options || ['default']).map(effort => <option key={effort} value={effort}>推理 · {data?.reasoning?.state === 'unsupported' ? '不支持' : data?.reasoning?.state === 'unknown' ? '未提供档位' : reasoningEffortLabel(effort)}</option>)}
          {!data?.reasoning?.managedByAccount && value?.reasoningEffort && data?.reasoning && !data.reasoning.options.includes(value.reasoningEffort) ? <option value={value.reasoningEffort}>推理 · 需重选</option> : null}
        </select></label>
        <CanvasContextWindowControl note="由 Hermes 按当前 API 的上下文容量管理和压缩；当前连接未提供可选档位。" />
        </CanvasModelSettingsPopover>
      </div>
    </div>
  </div>
}
