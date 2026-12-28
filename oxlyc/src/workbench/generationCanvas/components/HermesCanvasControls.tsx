import { useTranslation } from 'react-i18next'
import { CanvasSelectedSkill, CanvasSkillPicker, type SkillImporter } from './CanvasSkillPicker'
import type { NativeCanvasSkill } from '../agent/nativeCanvasClient'
import type { TextApiDefault } from '../../../../electron/catalog/textApiSelectionContract'
import type { useHermesCanvasModel } from './useHermesCanvasModel'
import { NativeCanvasReasoningControl } from './NativeCanvasReasoningControl'

export function HermesCanvasControls({ direct, options, preferred, onChange, onAddFiles, disabled, skills, skillId, importing, onSkillChange, onFocusInput, onDeleteSkill, onRenameSkill, deleting, importer }: {
  importer?: SkillImporter
  direct?: boolean; options: ReturnType<typeof useHermesCanvasModel>; preferred?: TextApiDefault
  onChange: (value: TextApiDefault) => void; onAddFiles: () => void; disabled: boolean
  skills: NativeCanvasSkill[]; skillId: string; importing: boolean
  onSkillChange: (id: string) => void; onFocusInput: () => void
  onDeleteSkill: (id: string) => void; onRenameSkill: (id: string, displayName: string) => Promise<void>; deleting?: string
}): React.JSX.Element {
  const { t } = useTranslation()
  const { data, choice, loading } = options
  const value: TextApiDefault | undefined = choice || preferred
  const id = (ref?: { vendorKey: string; modelKey: string } | null) => ref ? JSON.stringify([ref.vendorKey, ref.modelKey]) : ''
  const availableModels = data?.choices.filter(row => row.available) || []
  const selectedModel = availableModels.find(row => id(row) === id(value))
  const skillDisabled = disabled || importing || !!deleting
  return <div className="canvas-assistant__native-controls">
    <CanvasSelectedSkill skills={skills} skillId={skillId} disabled={skillDisabled} onSkillChange={onSkillChange} />
    <div className="canvas-assistant__native-toolbar">
      <CanvasSkillPicker importer={importer} skills={skills} skillId={skillId} disabled={disabled || !!deleting} onSkillChange={onSkillChange} onAddFiles={onAddFiles} onFocusInput={onFocusInput} onDeleteSkill={onDeleteSkill} onRenameSkill={onRenameSkill} />
      <div className="canvas-assistant__model">
        <select aria-label={direct ? 'Dopi API 对话模型' : 'Hermes 对话模型'} title={selectedModel?.label} value={id(selectedModel)} disabled={disabled || loading || !availableModels.length}
          onChange={event => { const item = data?.choices.find(row => id(row) === event.target.value); if (item?.available) onChange({ vendorKey: item.vendorKey, modelKey: item.modelKey, reasoningEffort: 'default' }) }}>
          {!selectedModel ? <option value="" disabled hidden>{loading ? '读取模型…' : availableModels.length ? '请选择可用模型' : '暂无可用模型'}</option> : null}
          {availableModels.map(row => <option key={id(row)} value={id(row)}>{row.label}</option>)}
        </select>
        {!direct && choice && data?.reasoning && !data.reasoning.managedByAccount &&
          <NativeCanvasReasoningControl disabled={disabled || loading} value={value?.reasoningEffort}
            model={{ id: id(choice), name: selectedModel?.label || t('generationCommon.workspace.chatModel'),
              reasoningEfforts: data.reasoning.state === 'available' ? data.reasoning.options : ['default'], defaultReasoningEffort: 'default' }}
            onChange={reasoningEffort => onChange({ ...choice, reasoningEffort: reasoningEffort || 'default' })} />}
      </div>
    </div>
  </div>
}
