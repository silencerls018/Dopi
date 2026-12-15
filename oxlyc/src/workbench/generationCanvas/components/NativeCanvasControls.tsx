import type { NativeCanvasSkill } from '../agent/nativeCanvasClient'
import type { NativeReasoningModel } from '../agent/nativeCanvasReasoning'
import { NativeCanvasReasoningControl } from './NativeCanvasReasoningControl'
import { CanvasSelectedSkill, CanvasSkillPicker } from './CanvasSkillPicker'
import type { CanvasContextWindow } from '../../../../electron/shared/canvasContextWindow'

export function NativeCanvasControls({ setupActions, models, model, skills, skillId, busy, loading, importing, error, onRetryModels, onOpenModels, skillNotice,
  reasoningEffort, onReasoningEffortChange, contextWindow, onContextWindowChange, onModelChange, onSkillChange, onFocusInput, onAddFiles, onDeleteSkill, onRenameSkill, deleting }: {
  setupActions?: React.ReactNode
  onRetryModels?: () => void
  onOpenModels?: () => void
  models: Array<NativeReasoningModel & { id: string; name: string; unavailableReason?: string; contextWindow?: CanvasContextWindow }>; model: string; skills: NativeCanvasSkill[]; skillId: string
  contextWindow?: number; onContextWindowChange?: (tokens?: number) => void
  reasoningEffort?: string; onReasoningEffortChange: (value: string) => void; onFocusInput: () => void
  skillNotice?: string; busy: boolean; loading: boolean; importing: boolean; error: string
  onModelChange: (model: string) => void; onSkillChange: (id: string) => void
  onAddFiles: () => void; onDeleteSkill: (id: string) => void; onRenameSkill: (id: string, displayName: string) => Promise<void>; deleting?: string
}): JSX.Element {
  const disabled = busy || loading || importing || !!deleting
  const availableModels = models.filter(row => !row.unavailableReason)
  const selectedModel = availableModels.find(row => row.id === model)
  return <div className="canvas-assistant__native-controls">
    {error ? <p className="canvas-assistant__native-error" role="alert">{error}</p> : null}
    {onRetryModels ? <button type="button" className="rounded-oxlyc-sm border border-oxlyc-line px-2 py-1 text-caption" disabled={disabled} onClick={onRetryModels}>重新读取模型</button> : null}
    {setupActions}
    <div className="canvas-assistant__sr-only" role="status" aria-label="Skill 选择状态">{skillId ? '仅用于下一条消息 · 发送后取消' : '未选择 Skill'}</div>
    {skillNotice ? <p className="canvas-assistant__skill-notice" role="status">{skillNotice}</p> : null}
    <CanvasSelectedSkill skills={skills} skillId={skillId} disabled={disabled} onSkillChange={onSkillChange} />
    <div className="canvas-assistant__native-toolbar">
      <CanvasSkillPicker skills={skills} skillId={skillId} disabled={disabled} filesDisabled={loading || importing || !!deleting} onSkillChange={onSkillChange} onAddFiles={onAddFiles} onFocusInput={onFocusInput} onDeleteSkill={onDeleteSkill} onRenameSkill={onRenameSkill} />
      <div className="canvas-assistant__model"><select aria-label="本机对话模型" value={selectedModel?.id || ''} disabled={disabled || !availableModels.length}
        onPointerDown={event => { if (event.button === 0) onOpenModels?.() }}
        onKeyDown={event => { if ([' ', 'Enter', 'ArrowDown', 'ArrowUp', 'F4'].includes(event.key)) onOpenModels?.() }}
        onChange={event => onModelChange(event.target.value)}>
        {!selectedModel ? <option value="" disabled hidden>{loading ? '检测中…' : availableModels.length ? '请选择可用模型' : '暂无可用模型'}</option> : null}
        {availableModels.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
      </select>
        {selectedModel ? <NativeCanvasReasoningControl model={selectedModel} value={reasoningEffort} disabled={disabled}
          contextWindow={contextWindow} onContextWindowChange={onContextWindowChange} onChange={onReasoningEffortChange} /> : null}
      </div>
    </div>
  </div>
}
