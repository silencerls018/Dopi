import { chatText } from '../../../../electron/shared/canvasChatCopy'
import { PENDING_FILE_REPLY, type PendingAssistantFile } from '../../../../electron/shared/assistantFiles'
import { deliveredCanvasFile, pendingCanvasFile, type CanvasChatActivity } from '../../../../electron/shared/canvasChat'
import type { WorkbenchAiMessage } from '../../ai/workbenchAiTypes'

export function pendingCanvasFiles(activities: CanvasChatActivity[], projectId: string, canvasId: string) {
  const drafts = new Map<string, { file: PendingAssistantFile; reason?: string }>()
  for (const activity of activities) {
    const file = pendingCanvasFile(activity)
    if (file?.projectId === projectId && file.canvasId === canvasId) drafts.set(file.id, { file, reason: activity.message })
  }
  return [...drafts.values()]
}

/** Commit only the host's actual name, including any collision suffix. A retry
 * can replace a reply under the same message ID while the save is in flight. */
export function recordSavedCanvasFile(messages: WorkbenchAiMessage[], messageId: string, draft: PendingAssistantFile,
  saved: { fileName: string; bytes: number }): WorkbenchAiMessage[] {
  return messages.map(message => {
    if (message.id !== messageId || message.role !== 'assistant' || !message.canvasActivity || saved.bytes !== draft.bytes) return message
    const matches = message.canvasActivity.filter(activity => {
      const file = pendingCanvasFile(activity)
      return file?.id === draft.id && file.projectId === draft.projectId && file.canvasId === draft.canvasId &&
        file.fileName === draft.fileName && file.bytes === draft.bytes
    })
    const last = matches.at(-1)
    if (!last) return message
    const deliveredFile = deliveredCanvasFile({ toolName: last.toolName, status: 'done',
      deliveredFile: { projectId: draft.projectId, fileName: saved.fileName, bytes: saved.bytes } })
    if (!deliveredFile) return message
    const canvasActivity = message.canvasActivity.map((step): CanvasChatActivity => {
      if (!matches.includes(step)) return step
      const base = { ...step, pendingFile: undefined, blockedByDopi: undefined }
      return step === last ? { ...base, label: chatText('保存到项目', 'Save to project'), status: 'done', message: chatText('文件已保存。', 'File saved.'), deliveredFile }
        : { ...base, message: chatText('此步骤未能导出，文件已在后续步骤保存。', 'This step failed to export. A later step saved the file.') }
    })
    const savedLast = message.content === PENDING_FILE_REPLY && !canvasActivity.some(step => step.pendingFile)
    return { ...message, canvasActivity, ...(savedLast && { content: chatText('文件已保存。', 'File saved.') }) }
  })
}
