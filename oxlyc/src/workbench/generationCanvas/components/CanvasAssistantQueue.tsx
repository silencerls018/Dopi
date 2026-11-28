import React from 'react'
import { IconArrowUp, IconCheck, IconClock, IconInfoCircle, IconPencil, IconTrash, IconX } from '@tabler/icons-react'
import type { CanvasQueuedMessage } from '../../../../electron/shared/canvasAssistantQueue'
import '../styles/canvasAssistantQueue.css'

export function CanvasAssistantQueue({ rows, busy, canSteer, paused, steerError, onSend, onDelete, onEditStart, onEdit, onEditCancel }: {
  rows: CanvasQueuedMessage[]; busy: boolean; canSteer: boolean; paused: boolean
  steerError?: (row: CanvasQueuedMessage) => string | undefined
  onSend: (id: string) => void; onDelete: (id: string) => void
  onEditStart: (id: string) => void; onEdit: (id: string, text: string) => void
  onEditCancel: (row: CanvasQueuedMessage) => void
}) {
  const [editing, setEditing] = React.useState<{ row: CanvasQueuedMessage; text: string } | null>(null)
  const pending = rows.some(row => row.state === 'sending')
  if (!rows.length) return null
  return <div className="canvas-assistant__queue" role="region" aria-label="排队消息">
    {rows.map((row, index) => <div key={row.id} className="canvas-assistant__queue-row" data-state={row.state} role="group" aria-label={`排队消息 ${index + 1}`}>
      <span className="canvas-assistant__queue-status" role="status"
        aria-label={row.error || (row.state === 'sending' ? '正在发送…' : row.state === 'editing' ? '修改中，暂不发送' : busy ? '本轮结束后发送' : '待发送')}
        title={row.error || (row.state === 'sending' ? '正在发送…' : row.state === 'editing' ? '修改中，暂不发送' : busy ? '本轮结束后发送' : '待发送')}>
        {row.error ? <IconInfoCircle size={13} aria-hidden="true" /> : <IconClock size={13} aria-hidden="true" />}
      </span>
      <div className="canvas-assistant__queue-actions">
        <button type="button" aria-label="立刻发送" disabled={paused || pending || !!row.attachmentError || (busy && (!canSteer || !!steerError?.(row))) || editing?.row.id === row.id}
          title={'立刻发送 · ' + ((busy && steerError?.(row)) || (busy && !canSteer ? '此连接尚未接通本轮追加；本轮结束后自动发送' : busy ? '追加到当前轮次，不停止当前任务' : '现在发送这条消息'))}
          onClick={() => onSend(row.id)}><IconArrowUp size={13} aria-hidden="true" /></button>
        <button type="button" aria-label="删除" title="删除" disabled={row.state === 'sending'} onClick={() => { if (editing?.row.id === row.id) setEditing(null); onDelete(row.id) }}><IconTrash size={13} aria-hidden="true" /></button>
        <button type="button" aria-label="修改" title="修改" disabled={row.state === 'sending' || !!editing} onClick={() => { setEditing({ row, text: row.text }); onEditStart(row.id) }}><IconPencil size={13} aria-hidden="true" /></button>
      </div>
      {editing?.row.id === row.id ? <div className="canvas-assistant__queue-editor">
        <textarea autoFocus aria-label="修改排队消息" value={editing.text} maxLength={256_000} onChange={event => setEditing({ ...editing, text: event.target.value })}
          onKeyDown={event => { if (event.key === 'Escape') { onEditCancel(editing.row); setEditing(null) } }} />
        <div><button type="button" aria-label="保存" title="保存修改" disabled={!editing.text.trim()} onClick={() => { onEdit(row.id, editing.text); setEditing(null) }}><IconCheck size={13} aria-hidden="true" /></button>
          <button type="button" aria-label="取消" title="取消修改" onClick={() => { onEditCancel(editing.row); setEditing(null) }}><IconX size={13} aria-hidden="true" /></button></div>
      </div> : <p className="canvas-assistant__queue-text" title={row.text}>{row.text}
        {row.attachments?.length ? <small className="canvas-assistant__queue-attachments">{row.attachments.map(item => item.fileName).join(' · ')}</small> : null}
        {row.nativeSkill ? <small className="canvas-assistant__queue-attachments">Skill · {row.nativeSkill.name}</small> : null}
      </p>}
    </div>)}
  </div>
}
