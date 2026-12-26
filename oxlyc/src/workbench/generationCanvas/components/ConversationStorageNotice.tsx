import React from 'react'
import { WorkbenchButton } from '../../../design'
import { getConversationStorageIssue, retryConversationStorage } from '../../ai/conversationPersistence'

/** The surrounding panel subscribes to conversation changes, including failed reads
 * before a thread exists. Retry storage only. Never re-run a model or a tool. */
export function ConversationStorageNotice({ projectId, en }: { projectId: string; en: boolean }) {
  const [pending, setPending] = React.useState(false)
  const issue = getConversationStorageIssue(projectId)
  if (!issue) return null
  const read = issue === 'read'
  const label = read ? (en ? 'Retry loading' : '重新读取') : (en ? 'Retry saving' : '重新保存')
  const detail = read
    ? (en ? 'Could not load this conversation. Sending is paused to protect your history.' : '未能读取会话。为保护原记录，已暂停发送。')
    : (en ? 'Changes are still in memory. Save before closing the app.' : '最新消息还没保存到磁盘，请先不要关闭软件。')
  return <div className="canvas-assistant__native-error" role="alert">
    {detail}{' '}
    <WorkbenchButton loading={pending} size="sm" onClick={async () => {
      setPending(true)
      try { await retryConversationStorage(projectId) } finally { setPending(false) }
    }}>{label}</WorkbenchButton>
  </div>
}
