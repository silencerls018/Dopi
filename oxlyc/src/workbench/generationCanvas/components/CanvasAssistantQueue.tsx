import { chatText } from '../../../../electron/shared/canvasChatCopy'
import { attachmentRequestText } from '../agent/canvasActivityText'
import React from 'react'
import { IconArrowBackUp, IconCheck, IconClock, IconInfoCircle, IconPencil, IconTrash, IconX } from '@tabler/icons-react'
import type { CanvasQueuedMessage } from '../../../../electron/shared/canvasAssistantQueue'
import '../styles/canvasAssistantQueue.css'

export function CanvasAssistantQueue({ rows, busy, canSteer, interrupt, paused, queueAction, getChoice, onSend, onDelete, onEditStart, onEdit, onEditCancel }: {
  rows: CanvasQueuedMessage[]; busy: boolean; canSteer: boolean; interrupt: boolean; paused: boolean
  queueAction: (row: CanvasQueuedMessage) => { fresh?: boolean; reason?: string }
  getChoice: (row: CanvasQueuedMessage) => { label: string; writingSkillPicker?: boolean } | undefined
  onSend: (id: string, fresh?: boolean) => void; onDelete: (id: string) => void
  onEditStart: (id: string) => void; onEdit: (id: string, text: string) => void
  onEditCancel: (row: CanvasQueuedMessage) => void
}) {
  const [editing, setEditing] = React.useState<{ row: CanvasQueuedMessage; text: string } | null>(null)
  const pending = rows.some(row => row.state === 'sending')
  const action = interrupt ? chatText('停止并补充', 'Stop and send') : chatText('立即发送', 'Send now')
  const actionHint = interrupt ? chatText('停止当前回复后，在同一会话发送补充', 'Stop the current reply, then send this in the same conversation')
    : busy ? chatText('现在提交给当前任务，助手会在可以接收时处理。不会停止当前回复。', 'Send to the active task now. The assistant will process it when ready without stopping the reply.') : chatText('现在发送这条消息', 'Send this message now')
  if (!rows.length) return null
  return <div className="canvas-assistant__queue" role="region" aria-label={chatText('排队消息', 'Queued messages')}>
    {rows.map((row, index) => {
      const { fresh, reason } = queueAction(row)
      const label = fresh ? chatText('停止旧轮并发送', 'Stop and send') : action
      const choice = getChoice(row)
      const sending = row.state === 'sending'
      const modifying = editing?.row.id === row.id || row.state === 'editing'
      const unavailable = busy && (!canSteer || !!reason)
      const detail = sending ? chatText('正在等待接收确认', 'Waiting for acknowledgement')
        : modifying ? chatText('修改中，暂不发送', 'Editing · Sending paused')
        : row.attachmentError || row.error || reason || (busy ? chatText('本轮结束后按顺序发送', 'Send in order after this reply') : chatText('待发送', 'Pending'))
      return <div key={row.id} className="canvas-assistant__queue-row" data-state={row.state} role="group" aria-label={chatText('排队消息 {1}', 'Queued message {1}', index + 1)}>
      <span className="canvas-assistant__queue-status" role="status" aria-label={detail} title={detail}>
        {row.error ? <IconInfoCircle size={13} aria-hidden="true" /> : <IconClock size={13} aria-hidden="true" />}
      </span>
      <div className="canvas-assistant__queue-actions">
        {!modifying && !unavailable && !row.attachmentError && row.state === 'held' &&
          <span className="canvas-assistant__queue-wait" title={detail}>{chatText('待核对', 'Check')}</span>}
        {modifying ? null : sending || unavailable || row.attachmentError ? <span className="canvas-assistant__queue-wait" title={reason || detail}>
          {sending ? chatText('确认中', 'Sending…') : row.error || row.attachmentError ? chatText('待核对', 'Check') : chatText('已排队', 'Queued')}
        </span> : <button key={label} type="button" className={interrupt || fresh ? 'canvas-assistant__queue-interrupt' : 'canvas-assistant__queue-send'}
          disabled={paused || pending}
          title={fresh ? chatText('停止当前回复，按本条消息指定的资产和操作开始新一轮', 'Stop the current reply and start a new turn with the specified assets and actions') : actionHint}
          onClick={() => onSend(row.id, fresh)}>{label}</button>}
        {choice?.writingSkillPicker ? <button type="button" aria-label={chatText('取消选择', 'Deselect')} title={chatText('取消排队，重新选择写词规则', 'Remove from queue and choose writing rules again')}
          disabled={row.state === 'sending'} onClick={() => onDelete(row.id)}><IconArrowBackUp size={14} aria-hidden="true" /></button> : <>
          <button type="button" aria-label={chatText('删除', 'Delete')} title={chatText('删除', 'Delete')} disabled={row.state === 'sending'} onClick={() => { if (editing?.row.id === row.id) setEditing(null); onDelete(row.id) }}><IconTrash size={13} aria-hidden="true" /></button>
          <button type="button" aria-label={chatText('修改', 'Edit')} title={chatText('修改', 'Edit')} disabled={row.state === 'sending' || !!editing} onClick={() => { setEditing({ row, text: row.text }); onEditStart(row.id) }}><IconPencil size={13} aria-hidden="true" /></button>
        </>}
      </div>
      {editing?.row.id === row.id ? <div className="canvas-assistant__queue-editor">
        <textarea autoFocus aria-label={chatText('修改排队消息', 'Edit queued message')} value={editing.text} maxLength={256_000} onChange={event => setEditing({ ...editing, text: event.target.value })}
          onKeyDown={event => { if (event.key === 'Escape') { onEditCancel(editing.row); setEditing(null) } }} />
        <div><button type="button" aria-label={chatText('保存', 'Save')} title={chatText('保存修改', 'Save changes')} disabled={!editing.text.trim()} onClick={() => { onEdit(row.id, editing.text); setEditing(null) }}><IconCheck size={13} aria-hidden="true" /></button>
          <button type="button" aria-label={chatText('取消', 'Cancel')} title={chatText('取消修改', 'Cancel changes')} onClick={() => { onEditCancel(editing.row); setEditing(null) }}><IconX size={13} aria-hidden="true" /></button></div>
      </div> : <p className="canvas-assistant__queue-text" title={row.text}>{choice?.label ?? attachmentRequestText(row.text, row.attachments)}
        {row.attachments?.length ? <small className="canvas-assistant__queue-attachments">{row.attachments.map(item => item.fileName).join(' · ')}</small> : null}
        {row.nativeSkill ? <small className="canvas-assistant__queue-attachments">Skill · {row.nativeSkill.name}</small> : null}
      </p>}
    </div>})}
  </div>
}
