import React from 'react'
import i18n from '../../../i18n'
import { importWorkbenchLocalAssetFile } from '../../api/assetUploadApi'
import { droppedChatFiles, folderArchiveName, isSkillFolderDrop, prepareDroppedSkill } from './skillFolderDrop'
import {
  COMPOSER_ATTACHMENT_MAX_BYTES,
  attachmentKindFromContentType,
  formatAttachmentSize,
  type ComposerAttachment,
} from './composerAttachmentTypes'

// composer 附件入口可接受的类型（点击上传 / 拖拽 / 粘贴共用）。
// 传输层格式无关（oxlyc-local），这里只做友好筛选 + 体验提示。
export const COMPOSER_ATTACHMENT_ACCEPT =
  'image/*,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.md,.markdown'

type SetAttachments = (updater: (prev: ComposerAttachment[]) => ComposerAttachment[]) => void
export type OnAttachmentStored = (file: File, url: string) => Promise<ComposerAttachment['source']>

let attachmentSeq = 0
function nextAttachmentId(): string {
  attachmentSeq += 1
  return `att_${Date.now().toString(36)}_${attachmentSeq}`
}

function readAssetUrl(asset: { data?: Record<string, unknown> }): string {
  const url = asset?.data?.url
  return typeof url === 'string' ? url : ''
}

export type UseComposerAttachments = {
  accept: string
  isDragging: boolean
  openFilePicker: () => void
  inputRef: React.RefObject<HTMLInputElement | null>
  onInputChange: (event: React.ChangeEvent<HTMLInputElement>) => void
  addFiles: (files: FileList | File[] | null | undefined, source?: ComposerAttachment['source'], onStored?: OnAttachmentStored) => void
  addReadyAttachment: (attachment: Pick<ComposerAttachment, 'fileName' | 'contentType' | 'url' | 'source'> & { sizeBytes?: number }) => void
  removeAttachment: (id: string) => void
  clearAttachments: () => void
  handlePaste: (event: React.ClipboardEvent) => void
  dragHandlers: {
    onDragEnter: (event: React.DragEvent) => void
    onDragOver: (event: React.DragEvent) => void
    onDragLeave: (event: React.DragEvent) => void
    onDrop: (event: React.DragEvent) => void
  }
}

// 把附件状态（来源可以是 store 或 useState）注入，hook 负责上传编排 + 拖拽/粘贴/选择三入口。
export function useComposerAttachments(opts: {
  attachments: ComposerAttachment[]
  setAttachments: SetAttachments
  onError?: (message: string) => void
  accept?: string
  maxBytes?: number | ((file: File) => number)
  projectId?: string
}): UseComposerAttachments {
  const { setAttachments, onError, projectId, maxBytes = COMPOSER_ATTACHMENT_MAX_BYTES } = opts
  const inputRef = React.useRef<HTMLInputElement>(null)
  const [dragDepth, setDragDepth] = React.useState(0)
  const packing = React.useRef(new Map<string, SetAttachments>())
  React.useEffect(() => {
    const active = packing.current
    return () => active.clear()
  }, [])

  const uploadOne = React.useCallback(async (id: string, input: File, onStored?: OnAttachmentStored) => {
    const folder = isSkillFolderDrop(input)
    let file = input
    let skillFileCount: number | undefined
    if (folder) packing.current.set(id, setAttachments)
    try {
      if (projectId !== undefined && !projectId.trim()) throw new Error('请先打开项目画布')
      if (folder) {
        const packed = await prepareDroppedSkill(input, projectId || '')
        if (!packing.current.has(id)) return
        file = packed.file
        skillFileCount = packed.count
      }
      const asset = await importWorkbenchLocalAssetFile(file, undefined, projectId === undefined ? undefined : { projectId })
      const url = readAssetUrl(asset)
      if (!url) throw new Error(i18n.t('runtime.attachments.uploadNoUrl'))
      const source = onStored ? await onStored(file, url) : undefined
      setAttachments((prev) =>
        prev.map((item) => {
          if (item.id !== id) return item
          if (item.previewUrl) {
            try { URL.revokeObjectURL(item.previewUrl) } catch { /* noop */ }
          }
          return { ...item, status: 'ready', url, previewUrl: undefined, ...(source && { source }),
            ...(folder ? { sizeBytes: file.size, skillFileCount } : {}) }
        }),
      )
    } catch (caught: unknown) {
      const message = caught instanceof Error && ['NotFoundError', 'NotReadableError'].includes(caught.name)
        ? i18n.t('runtime.attachments.unreadable')
        : caught instanceof Error ? caught.message : i18n.t('runtime.attachments.uploadFailed')
      if (folder) {
        if (!packing.current.has(id)) return
        setAttachments(prev => prev.filter(item => item.id !== id))
        onError?.(i18n.t('runtime.attachments.folderFailed', { name: input.name, message }))
        return
      }
      setAttachments((prev) =>
        prev.map((item) => (item.id === id ? { ...item, status: 'error', error: message } : item)),
      )
      onError?.(i18n.t('runtime.attachments.uploadFailedWithName', { name: file.name, message }))
    } finally {
      if (folder) packing.current.delete(id)
    }
  }, [setAttachments, projectId, onError])

  const addFiles = React.useCallback((files: FileList | File[] | null | undefined, source?: ComposerAttachment['source'], onStored?: OnAttachmentStored) => {
    const list = files ? Array.from(files) : []
    if (!list.length) return
    onError?.('')
    const accepted: Array<{ id: string; file: File }> = []
    const nextAttachments: ComposerAttachment[] = []
    for (const file of list) {
      if (isSkillFolderDrop(file)) {
        const id = nextAttachmentId()
        nextAttachments.push({ id, fileName: folderArchiveName(file), contentType: 'application/zip',
          sizeBytes: 0, status: 'uploading', kind: 'file', skillFileCount: 0 })
        accepted.push({ id, file })
        continue
      }
      const limit = typeof maxBytes === 'function' ? maxBytes(file) : maxBytes
      if (file.size > limit) {
        onError?.(
          i18n.t('runtime.attachments.tooLarge', {
            name: file.name,
            limit: formatAttachmentSize(limit),
          }),
        )
        continue
      }
      const id = nextAttachmentId()
      const kind = attachmentKindFromContentType(file.type)
      const previewUrl = kind === 'image' ? URL.createObjectURL(file) : undefined
      nextAttachments.push({
        id,
        fileName: file.name || 'asset',
        contentType: file.type || 'application/octet-stream',
        sizeBytes: file.size,
        kind,
        status: 'uploading',
        previewUrl,
        ...(source ? { source } : {}),
      })
      accepted.push({ id, file })
    }
    if (!nextAttachments.length) return
    setAttachments((prev) => [...prev, ...nextAttachments])
    for (const { id, file } of accepted) void uploadOne(id, file, onStored)
  }, [setAttachments, uploadOne, maxBytes, onError])

  const addReadyAttachment = React.useCallback((attachment: Pick<ComposerAttachment, 'fileName' | 'contentType' | 'url' | 'source'> & { sizeBytes?: number }) => {
    if (!attachment.url) return
    setAttachments((prev) => [...prev, {
      id: nextAttachmentId(),
      fileName: attachment.fileName,
      contentType: attachment.contentType,
      sizeBytes: attachment.sizeBytes || 0,
      kind: attachmentKindFromContentType(attachment.contentType),
      status: 'ready',
      url: attachment.url,
      ...(attachment.source ? { source: attachment.source } : {}),
    }])
  }, [setAttachments])

  const removeAttachment = React.useCallback((id: string) => {
    packing.current.delete(id)
    setAttachments((prev) => {
      const target = prev.find((item) => item.id === id)
      if (target?.previewUrl) {
        try { URL.revokeObjectURL(target.previewUrl) } catch { /* noop */ }
      }
      return prev.filter((item) => item.id !== id)
    })
  }, [setAttachments])

  const clearAttachments = React.useCallback(() => {
    for (const [id, owner] of packing.current) if (owner === setAttachments) packing.current.delete(id)
    setAttachments((prev) => {
      for (const item of prev) {
        if (item.previewUrl) {
          try { URL.revokeObjectURL(item.previewUrl) } catch { /* noop */ }
        }
      }
      return []
    })
  }, [setAttachments])

  const filePickerAdd = React.useRef<typeof addFiles | null>(null)
  const openFilePicker = React.useCallback(() => {
    filePickerAdd.current = addFiles
    inputRef.current?.click()
  }, [addFiles])

  const onInputChange = React.useCallback((event: React.ChangeEvent<HTMLInputElement>) => {
    const add = filePickerAdd.current || addFiles
    filePickerAdd.current = null
    add(event.currentTarget.files)
    event.currentTarget.value = ''
  }, [addFiles])

  const handlePaste = React.useCallback((event: React.ClipboardEvent) => {
    if (event.defaultPrevented || !event.clipboardData) return
    const files = droppedChatFiles(event.clipboardData)
    if (!files.length) {
      if (event.clipboardData.types?.includes('Files')) onError?.(i18n.t('runtime.attachments.unreadable'))
      return
    }
    event.preventDefault()
    addFiles(files)
  }, [addFiles, onError])

  const hasFiles = (event: React.DragEvent): boolean =>
    Array.from(event.dataTransfer?.types || []).includes('Files')

  const dragHandlers = {
    onDragEnter: (event: React.DragEvent) => {
      if (!hasFiles(event)) return
      event.preventDefault()
      setDragDepth((depth) => depth + 1)
    },
    onDragOver: (event: React.DragEvent) => {
      if (!hasFiles(event)) return
      event.preventDefault()
    },
    onDragLeave: (event: React.DragEvent) => {
      if (!hasFiles(event)) return
      setDragDepth((depth) => Math.max(0, depth - 1))
    },
    onDrop: (event: React.DragEvent) => {
      if (!hasFiles(event)) return
      event.preventDefault()
      setDragDepth(0)
      addFiles(droppedChatFiles(event.dataTransfer))
    },
  }

  return {
    accept: opts.accept ?? COMPOSER_ATTACHMENT_ACCEPT,
    isDragging: dragDepth > 0,
    openFilePicker,
    inputRef,
    onInputChange,
    addFiles,
    addReadyAttachment,
    removeAttachment,
    clearAttachments,
    handlePaste,
    dragHandlers,
  }
}
