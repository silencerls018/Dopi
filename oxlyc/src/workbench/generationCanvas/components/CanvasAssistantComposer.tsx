import { chatText } from '../../../../electron/shared/canvasChatCopy'
import { IconArrowUp, IconPlayerStopFilled, IconPlus } from '@tabler/icons-react'
import { WorkbenchIconButton } from '../../../design'
import { AutoGrowTextarea } from '../../ai/composer/AutoGrowTextarea'
import { handleAiComposerKeyDown } from '../../ai/aiComposerKeyboard'
import { useId, useSyncExternalStore, type ComponentProps, type ReactNode, type Ref } from 'react'
import { AttachmentRail } from '../../ai/composer/AttachmentRail'
import type { useNativeCanvasAttachments } from './useNativeCanvasAttachments'
import { FOCUS_CANVAS_CHAT_REFERENCE_EVENT } from '../agent/canvasChatReferences'
import '../styles/canvasAssistantAttachments.css'
import '../styles/canvasAssistantComposer.css'
import { ShotBlockingModelPicker } from './ShotBlockingModelPicker'
import { isShotBlockingDraftRequest } from './shotBlockingDraft'

// Keep controlled input updates local, including IME composition and external draft restores.
export function CanvasDraftComposer({ subscribe, getDraft, ...props }: Omit<ComponentProps<typeof CanvasAssistantComposer>, 'draft'> & {
  subscribe: (notify: () => void) => () => void
  getDraft: () => string
}) {
  const draft = useSyncExternalStore(subscribe, getDraft)
  return <CanvasAssistantComposer {...props} draft={draft} />
}

export function CanvasAssistantComposer({ draft, busy, paused, inputDisabled = paused, onDraftChange, onSubmit, onStop, controls, notice, suggestions, hint, placeholder, formRef, attachmentInput, attachmentScope, draftScope }: {
  draft: string; busy: boolean; paused?: boolean; inputDisabled?: boolean
  onDraftChange: (value: string) => void; onSubmit: () => void; onStop: () => void
  controls?: ReactNode; notice?: ReactNode; suggestions?: ReactNode; hint?: string; placeholder?: string
  formRef?: Ref<HTMLFormElement>
  attachmentInput?: ReturnType<typeof useNativeCanvasAttachments>
  attachmentScope?: { projectId: string; canvasId: string }
  draftScope?: string
}): React.JSX.Element {
  const hintId = useId()
  const hasDraft = !!draft.trim() || !!attachmentInput?.availableCount
  const showStop = busy && !hasDraft
  const textarea = <AutoGrowTextarea aria-label={chatText('画布助手输入', 'Canvas assistant input')} aria-describedby={hintId} placeholder={placeholder || chatText('告诉我想怎样调整画布…', 'Tell me what to change on the canvas…')} value={draft} disabled={inputDisabled}
    onPaste={attachmentInput?.handlePaste}
    onChange={event => onDraftChange(event.target.value)}
    onKeyDown={event => handleAiComposerKeyDown(event, () => event.currentTarget.form?.requestSubmit())} />
  const help = hint || (paused ? chatText('项目正在切换或重置', 'Switching or resetting the project') : chatText('修改可通过画布撤销', 'You can undo changes on the canvas'))
  return <form ref={formRef} className="canvas-assistant__composer" onSubmit={event => { event.preventDefault(); if (!paused && !attachmentInput?.blocked) onSubmit() }}
    data-canvas-chat-drop={attachmentScope ? 'assistant' : undefined} data-project-id={attachmentScope?.projectId} data-canvas-id={attachmentScope?.canvasId}
    data-file-dragging={attachmentInput?.isDragging || undefined} {...attachmentInput?.dragHandlers}>
    <div className="canvas-assistant__composer-surface">
      {notice && <div className="canvas-assistant__composer-notice">{notice}</div>}
      {attachmentInput ? <>
        <input hidden type="file" multiple aria-label={chatText('添加聊天文件', 'Attach files')} ref={attachmentInput.inputRef} accept={attachmentInput.accept} onChange={attachmentInput.onInputChange} />
        {attachmentInput.attachments.length ? <div className="canvas-assistant__attachments" aria-label={chatText('本条消息的附件', 'Attachments for this message')}>
          <AttachmentRail attachments={attachmentInput.attachments} onRemove={attachmentInput.removeAttachment} />
          {attachmentInput.attachments.filter(item => item.source).map(item => <button type="button" key={item.id} className="canvas-assistant__attachment-source" title={chatText('定位画布中的源节点', 'Find the source node on the canvas')}
            onClick={() => window.dispatchEvent(new CustomEvent(FOCUS_CANVAS_CHAT_REFERENCE_EVENT, { detail: { kind: 'node', id: item.source!.nodeId, projectId: item.source!.projectId, canvasId: item.source!.canvasId } }))}>↗ {item.fileName}</button>)}
        </div> : null}
        {attachmentInput.isDragging ? <div className="canvas-assistant__attachment-hint">{chatText('松开添加文件或 Skill 文件夹', 'Drop files or a skill folder here')}</div> : null}
        {attachmentInput.blocked ? <div className="canvas-assistant__attachment-hint">
          {attachmentInput.attachments.some(item => item.status === 'error') ? chatText('请移除导入失败的附件后再发送。', 'Remove failed attachments before sending.') : chatText('正在准备附件，完成后即可发送。', 'Preparing attachments. You can send once they’re ready.')}
        </div> : null}
        {attachmentInput.error ? <div className="canvas-assistant__native-error" role="alert">{attachmentInput.error}<button type="button" aria-label={chatText('关闭附件提示', 'Dismiss attachment notice')} onClick={attachmentInput.clearError}>×</button></div> : null}
      </> : null}
      {textarea}
      {suggestions}
      {isShotBlockingDraftRequest(draft) && <ShotBlockingModelPicker key={draftScope} draft={draft} disabled={inputDisabled} onChange={onDraftChange}/>}
      <div className="canvas-assistant__composer-footer">
        <div className="canvas-assistant__composer-controls">{controls || <div className="canvas-assistant__hermes-controls">
          {attachmentInput ? <WorkbenchIconButton type="button" label={chatText('添加附件', 'Add attachment')} title={chatText('添加文件，包括图片、文档和压缩包', 'Add files, including images, documents and archives')} disabled={inputDisabled}
            onClick={attachmentInput.openFilePicker} icon={<IconPlus size={15} />} /> : null}
          </div>}</div>
        <div className="canvas-assistant__composer-actions">
          <WorkbenchIconButton type={showStop ? 'button' : 'submit'} label={showStop ? chatText('停止回复', 'Stop response') : chatText('发送', 'Send')}
            title={busy && hasDraft ? chatText('加入队列，本轮结束后发送', 'Queue this message until the current reply finishes') : undefined}
            className="canvas-assistant__send" disabled={!showStop && (paused || !hasDraft || attachmentInput?.blocked)}
            onClick={showStop ? onStop : undefined} icon={showStop ? <IconPlayerStopFilled size={13} /> : <IconArrowUp size={18} stroke={2.2} />} />
        </div>
      </div>
      <span className="canvas-assistant__sr-only" id={hintId}>{help}</span>
    </div>
  </form>
}
