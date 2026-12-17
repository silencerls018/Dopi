import { IconChevronDown, IconInfoCircle } from '@tabler/icons-react'
import type { NativeCanvasSkill } from '../agent/nativeCanvasClient'
import type { NativeReasoningModel } from '../agent/nativeCanvasReasoning'
import { NativeCanvasReasoningControl } from './NativeCanvasReasoningControl'
import { CanvasSelectedSkill, CanvasSkillPicker } from './CanvasSkillPicker'
import type { CanvasContextWindow } from '../../../../electron/shared/canvasContextWindow'

// Keep the client's actual first sentence. A failed connection can also mean
// a timeout, even when the runtime reports loggedIn=false.
function SetupNotice({ message }: { message: string }) {
  const split = message.match(/^(.{1,56}?)(?:[。]|\.(?=\s))\s*([\s\S]+)$/u)
  return split ? <details className="canvas-assistant__setup-info">
    <summary><IconInfoCircle size={15} aria-hidden="true"/>{split[1]}<IconChevronDown size={12} aria-hidden="true"/></summary>
    <p>{split[2]}</p>
  </details> : <p className="canvas-assistant__native-error" role="alert">{message}</p>
}

export function NativeCanvasNotice({ message, setup, pet, onRetryModels, disabled, children }: {
  message: string; setup: boolean; pet: boolean; onRetryModels?: () => void; disabled: boolean; children: React.ReactNode
}) {
  const status = message && (setup ? <SetupNotice key={message} message={message} />
    : <p className="canvas-assistant__native-error" role="alert">{message}</p>)
  const retry = onRetryModels && <button type="button" className="rounded-oxlyc-sm border border-oxlyc-line px-2 py-1 text-caption"
    disabled={disabled} onClick={onRetryModels}>重新读取模型</button>
  if (pet && setup) return <>
    <div className="canvas-assistant__setup" role="status">{status}{children}</div>
    {retry}
  </>
  return <>{status}{retry}{children}</>
}

export function NativeCanvasControls({ notice, hideEmptyModel, models, model, skills, skillId, busy, loading, importing, onOpenModels, skillNotice,
  reasoningEffort, onReasoningEffortChange, contextWindow, onContextWindowChange, onModelChange, onSkillChange, onFocusInput, onAddFiles, onDeleteSkill, onRenameSkill, deleting }: {
  notice?: React.ReactNode; hideEmptyModel?: boolean
  onOpenModels?: () => void
  models: Array<NativeReasoningModel & { id: string; name: string; unavailableReason?: string; contextWindow?: CanvasContextWindow }>; model: string; skills: NativeCanvasSkill[]; skillId: string
  contextWindow?: number; onContextWindowChange?: (tokens?: number) => void
  reasoningEffort?: string; onReasoningEffortChange: (value: string) => void; onFocusInput: () => void
  skillNotice?: string; busy: boolean; loading: boolean; importing: boolean
  onModelChange: (model: string) => void; onSkillChange: (id: string) => void
  onAddFiles: () => void; onDeleteSkill: (id: string) => void; onRenameSkill: (id: string, displayName: string) => Promise<void>; deleting?: string
}): JSX.Element {
  const disabled = busy || loading || importing || !!deleting
  const availableModels = models.filter(row => !row.unavailableReason)
  const selectedModel = availableModels.find(row => row.id === model)
  return <div className="canvas-assistant__native-controls">
    {notice}
    <div className="canvas-assistant__sr-only" role="status" aria-label="Skill 选择状态">{skillId ? '仅用于下一条消息 · 发送后取消' : '未选择 Skill'}</div>
    {skillNotice ? <p className="canvas-assistant__skill-notice" role="status">{skillNotice}</p> : null}
    <CanvasSelectedSkill skills={skills} skillId={skillId} disabled={disabled} onSkillChange={onSkillChange} />
    <div className="canvas-assistant__native-toolbar">
      <CanvasSkillPicker skills={skills} skillId={skillId} disabled={disabled} filesDisabled={loading || importing || !!deleting} onSkillChange={onSkillChange} onAddFiles={onAddFiles} onFocusInput={onFocusInput} onDeleteSkill={onDeleteSkill} onRenameSkill={onRenameSkill} />
      {(!hideEmptyModel || availableModels.length > 0) && <div className="canvas-assistant__model"><select aria-label="本机对话模型" title={selectedModel?.name} value={selectedModel?.id || ''} disabled={disabled || !availableModels.length}
        onPointerDown={event => { if (event.button === 0) onOpenModels?.() }}
        onKeyDown={event => { if ([' ', 'Enter', 'ArrowDown', 'ArrowUp', 'F4'].includes(event.key)) onOpenModels?.() }}
        onChange={event => onModelChange(event.target.value)}>
        {!selectedModel ? <option value="" disabled hidden>{loading ? '检测中…' : availableModels.length ? '请选择可用模型' : '暂无可用模型'}</option> : null}
        {availableModels.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
      </select>
        {selectedModel ? <NativeCanvasReasoningControl model={selectedModel} value={reasoningEffort} disabled={disabled}
          contextWindow={contextWindow} onContextWindowChange={onContextWindowChange} onChange={onReasoningEffortChange} /> : null}
      </div>}
    </div>
  </div>
}
