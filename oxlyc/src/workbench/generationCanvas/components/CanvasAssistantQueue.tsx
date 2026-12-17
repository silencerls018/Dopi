import React from 'react'
import { IconArrowBackUp, IconArrowUp, IconCheck, IconClock, IconInfoCircle, IconPencil, IconTrash, IconX } from '@tabler/icons-react'
import type { CanvasQueuedMessage } from '../../../../electron/shared/canvasAssistantQueue'
import '../styles/canvasAssistantQueue.css'

export function CanvasAssistantQueue({ rows, busy, canSteer, interrupt, paused, steerError, needsFreshScope, getChoice, onSend, onDelete, onEditStart, onEdit, onEditCancel }: {
  rows: CanvasQueuedMessage[]; busy: boolean; canSteer: boolean; interrupt: boolean; paused: boolean
  steerError?: (row: CanvasQueuedMessage) => string | undefined
  needsFreshScope?: (row: CanvasQueuedMessage) => boolean
  getChoice: (row: CanvasQueuedMessage) => { label: string; writingSkillPicker?: boolean } | undefined
  onSend: (id: string) => void; onDelete: (id: string) => void
  onEditStart: (id: string) => void; onEdit: (id: string, text: string) => void
  onEditCancel: (row: CanvasQueuedMessage) => void
}) {
  const [editing, setEditing] = React.useState<{ row: CanvasQueuedMessage; text: string } | null>(null)
  const pending = rows.some(row => row.state === 'sending')
  const action = interrupt ? '停止并补充' : '立刻发送'
  const actionHint = interrupt ? '停止当前回复，发送这条补充消息'
    : !busy ? '现在发送这条消息' : canSteer ? '追加到当前回复' : '正在等待当前会话接收补充，消息已排队'
  if (!rows.length) return null
  return <div className="canvas-assistant__queue" role="region" aria-label="排队消息">
    {rows.map((row, index) => {
      const fresh = busy && needsFreshScope?.(row)
      const reason = busy && !fresh ? steerError?.(row) : undefined
      const label = fresh ? '停止旧轮并发送' : action
      const choice = getChoice(row)
      return <div key={row.id} className="canvas-assistant__queue-row" data-state={row.state} role="group" aria-label={`排队消息 ${index + 1}`}>
      <span className="canvas-assistant__queue-status" role="status"
        aria-label={row.error || (row.state === 'sending' ? '正在发送…' : row.state === 'editing' ? '修改中，暂不发送' : busy ? '本轮结束后发送' : '待发送')}
        title={row.error || (row.state === 'sending' ? '正在发送…' : row.state === 'editing' ? '修改中，暂不发送' : busy ? '本轮结束后发送' : '待发送')}>
        {row.error ? <IconInfoCircle size={13} aria-hidden="true" /> : <IconClock size={13} aria-hidden="true" />}
      </span>
      <div className="canvas-assistant__queue-actions">
        <button type="button" aria-label={label} className={interrupt || fresh ? 'canvas-assistant__queue-interrupt' : undefined}
          disabled={paused || pending || !!row.attachmentError || (busy && (!canSteer || !!reason)) || editing?.row.id === row.id}
          title={fresh ? '停止当前回复，按本条消息指定的资产和操作开始新一轮' : action + ' · ' + (reason || actionHint)}
          onClick={() => onSend(row.id)}>{interrupt || fresh ? label : <IconArrowUp size={13} aria-hidden="true" />}</button>
        {choice?.writingSkillPicker ? <button type="button" aria-label="取消选择" title="取消排队，重新选择写词规则"
          disabled={row.state === 'sending'} onClick={() => onDelete(row.id)}><IconArrowBackUp size={14} aria-hidden="true" /></button> : <>
          <button type="button" aria-label="删除" title="删除" disabled={row.state === 'sending'} onClick={() => { if (editing?.row.id === row.id) setEditing(null); onDelete(row.id) }}><IconTrash size={13} aria-hidden="true" /></button>
          <button type="button" aria-label="修改" title="修改" disabled={row.state === 'sending' || !!editing} onClick={() => { setEditing({ row, text: row.text }); onEditStart(row.id) }}><IconPencil size={13} aria-hidden="true" /></button>
        </>}
      </div>
      {editing?.row.id === row.id ? <div className="canvas-assistant__queue-editor">
        <textarea autoFocus aria-label="修改排队消息" value={editing.text} maxLength={256_000} onChange={event => setEditing({ ...editing, text: event.target.value })}
          onKeyDown={event => { if (event.key === 'Escape') { onEditCancel(editing.row); setEditing(null) } }} />
        <div><button type="button" aria-label="保存" title="保存修改" disabled={!editing.text.trim()} onClick={() => { onEdit(row.id, editing.text); setEditing(null) }}><IconCheck size={13} aria-hidden="true" /></button>
          <button type="button" aria-label="取消" title="取消修改" onClick={() => { onEditCancel(editing.row); setEditing(null) }}><IconX size={13} aria-hidden="true" /></button></div>
      </div> : <p className="canvas-assistant__queue-text">{choice?.label ?? row.text}
        {row.attachments?.length ? <small className="canvas-assistant__queue-attachments">{row.attachments.map(item => item.fileName).join(' · ')}</small> : null}
        {row.nativeSkill ? <small className="canvas-assistant__queue-attachments">Skill · {row.nativeSkill.name}</small> : null}
      </p>}
    </div>})}
  </div>
}
