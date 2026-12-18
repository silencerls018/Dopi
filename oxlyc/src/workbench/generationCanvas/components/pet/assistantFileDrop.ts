import React from 'react'
import { toast } from '../../../../ui/toast'
import { droppedChatFiles } from '../../../ai/composer/skillFolderDrop'
import type { OnAttachmentStored, UseComposerAttachments } from '../../../ai/composer/useComposerAttachments'

type Batch = { files: File[]; roleId: string; threadId?: string; onStored?: OnAttachmentStored }
type Receive = UseComposerAttachments['addFiles']

// An unopened assistant is lazy-loaded. Keep the actual File objects only until
// the matching chat has hydrated. Every project, scene and history reset owns
// a separate inbox, never a global queue or a serializable canvas snapshot.
export function createAssistantFileInbox() {
  const pending: Batch[] = []
  let receive: ((batch: Batch) => void) | undefined
  return {
    put(batch: Batch) {
      if (receive) receive(batch)
      else pending.push(batch)
    },
    connect(roleId: string, threadId: string, addFiles: Receive) {
      const deliver = (batch: Batch) => {
        if (batch.roleId !== roleId || (batch.threadId && batch.threadId !== threadId)) {
          toast('聊天已切换，请把文件重新拖到目标聊天。', 'warning')
          return
        }
        if (batch.onStored) addFiles(batch.files, undefined, batch.onStored)
        else addFiles(batch.files)
      }
      receive = deliver
      pending.splice(0).forEach(deliver)
      return () => { if (receive === deliver) receive = undefined }
    },
  }
}

export const AssistantFileInbox = React.createContext<ReturnType<typeof createAssistantFileInbox> | null>(null)

export function assistantFileDropHandlers<T extends HTMLElement = HTMLElement>(
  accept: (files: File[], target: T) => void, highlight?: (active: boolean) => void,
) {
  function claim(event: React.DragEvent<T>) {
    // The nested composer already handles its own drops and preview.
    if (event.defaultPrevented || !event.dataTransfer?.types.includes('Files')) return false
    event.preventDefault()
    event.stopPropagation()
    return true
  }
  function over(event: React.DragEvent<T>) {
    if (!claim(event)) return
    event.dataTransfer.dropEffect = 'copy'
    highlight?.(true)
  }
  return {
    onDragEnter: over,
    onDragOver: over,
    onDragLeave(event: React.DragEvent<T>) {
      if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
      highlight?.(false)
    },
    onDrop(event: React.DragEvent<T>) {
      if (!claim(event)) return
      highlight?.(false)
      // Chromium clears DataTransfer once the drop handler returns.
      const files = droppedChatFiles(event.dataTransfer)
      if (files.length) accept(files, event.currentTarget)
      else toast('未读到文件，请从本机拖入文件，或点击加号选择文件。', 'warning')
    },
  }
}

export function useAssistantFileDrop(addFiles: Receive, ready: boolean, roleId: string, threadId: string, open: () => void) {
  const inbox = React.useContext(AssistantFileInbox)
  React.useEffect(() => {
    if (ready) return inbox?.connect(roleId, threadId, addFiles)
  }, [inbox, ready, roleId, threadId, addFiles])
  return assistantFileDropHandlers(files => {
    open()
    if (ready) addFiles(files)
    else if (inbox) inbox.put({ roleId, threadId: threadId || undefined, files })
    else toast('请等聊天加载完成后再添加文件。', 'warning')
  })
}
