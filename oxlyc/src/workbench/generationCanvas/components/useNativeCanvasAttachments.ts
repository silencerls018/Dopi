import React from 'react'
import { useComposerAttachments } from '../../ai/composer/useComposerAttachments'
import type { ComposerAttachment } from '../../ai/composer/composerAttachmentTypes'
import type { CanvasAssistantAttachment } from '../../../../electron/shared/canvasAttachments'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { hostedAssetUrl, importWorkbenchRemoteAssetUrl } from '../../api/assetUploadApi'
import { nativeCanvasAttachmentLimit, readyCanvasAttachments } from '../agent/nativeCanvasAttachments'

// Attachments are stored as project files. Model-readable formats are checked by
// the attachment reader, not hidden by the operating system's file picker.
export const NATIVE_CANVAS_ATTACHMENT_ACCEPT = ''
/** Each draft owns its upload callbacks, even when the user switches canvas, agent or chat mid-import. */
export function useNativeCanvasAttachments(enabled: boolean, scope: string, projectId: string, canvasId: string) {
  const [drafts, setDrafts] = React.useState<Record<string, ComposerAttachment[]>>({})
  const [errors, setErrors] = React.useState<Record<string, string>>({})
  const reserved = React.useRef(new Map<string, Set<string>>())
  const [, refreshReservation] = React.useState(0)
  const draftsRef = React.useRef(drafts)
  draftsRef.current = drafts
  const alive = React.useRef(true)
  React.useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      Object.values(draftsRef.current).flat().forEach(item => { if (item.previewUrl) URL.revokeObjectURL(item.previewUrl) })
    }
  }, [])
  const attachments = enabled ? drafts[scope] || [] : []
  const setAttachments = React.useCallback((update: (items: ComposerAttachment[]) => ComposerAttachment[]) => {
    if (!alive.current) return
    setDrafts(current => ({ ...current, [scope]: update(current[scope] || []) }))
  }, [scope])
  const onError = React.useCallback((text: string) => { if (alive.current) setErrors(current => ({ ...current, [scope]: text })) }, [scope])
  const composer = useComposerAttachments({ attachments, setAttachments, projectId, accept: NATIVE_CANVAS_ATTACHMENT_ACCEPT, maxBytes: nativeCanvasAttachmentLimit, onError })
  const { addFiles, addReadyAttachment } = composer
  const queuedAttachment = useGenerationCanvasStore(state => state.generationAiQueuedAttachment)
  React.useEffect(() => {
    if (!enabled || !projectId || !canvasId || !queuedAttachment) return
    // A receipt may outlive its originating canvas; never reinterpret it in the new canvas.
    const source = queuedAttachment.source
    if (source && (source.projectId !== projectId || source.canvasId !== canvasId)) return
    useGenerationCanvasStore.getState().setGenerationAiQueuedAttachment(null)
    if (queuedAttachment.draftScope && queuedAttachment.draftScope !== scope) {
      onError('聊天已切换，请在需要的聊天里重新引用这个节点。')
      return
    }
    if (source && (draftsRef.current[scope] || []).some(item => item.source?.nodeId === source.nodeId && item.source.canvasId === source.canvasId && item.source.projectId === source.projectId)) return
    if (queuedAttachment.content !== undefined) {
      const file = new File([queuedAttachment.content], queuedAttachment.fileName, { type: queuedAttachment.contentType })
      addFiles([file], source)
    } else if (queuedAttachment.url.startsWith(`oxlyc-local://asset/${encodeURIComponent(projectId)}/`)) addReadyAttachment(queuedAttachment)
    else if (queuedAttachment.url.startsWith('oxlyc-local:')) {
      onError('这个节点的文件来自其他项目，请先将文件添加到当前项目后再引用。')
    }
    else {
      const id = crypto.randomUUID()
      setAttachments(items => [...items, { id, fileName: queuedAttachment.fileName, contentType: queuedAttachment.contentType,
        kind: queuedAttachment.contentType.startsWith('image/') ? 'image' : 'file', sizeBytes: queuedAttachment.sizeBytes || 0, status: 'uploading', source }])
      void importWorkbenchRemoteAssetUrl(queuedAttachment.url, queuedAttachment.fileName, { projectId }).then(asset => {
        const url = hostedAssetUrl(asset)
        if (!url) throw new Error('画布素材未能保存到当前项目')
        setAttachments(items => items.map(item => item.id === id ? { ...item, status: 'ready', url } : item))
      }).catch(error => setAttachments(items => items.map(item => item.id === id ? { ...item, status: 'error', error: error instanceof Error ? error.message : String(error) } : item)))
    }
  }, [enabled, projectId, canvasId, queuedAttachment, scope, addFiles, addReadyAttachment, setAttachments, onError])
  const consume = React.useCallback((snapshot: readonly CanvasAssistantAttachment[]) => {
    const ids = new Set(snapshot.map(item => item.id))
    snapshot.forEach(item => reserved.current.get(scope)?.delete(item.id))
    setAttachments(items => items.filter(item => !ids.has(item.id)))
  }, [setAttachments, scope])
  const reserve = React.useCallback((snapshot: readonly CanvasAssistantAttachment[]) => {
    const ids = reserved.current.get(scope) || new Set<string>()
    snapshot.forEach(item => ids.add(item.id)); reserved.current.set(scope, ids)
    refreshReservation(value => value + 1)
  }, [scope])
  const release = React.useCallback((snapshot: readonly CanvasAssistantAttachment[]) => {
    snapshot.forEach(item => reserved.current.get(scope)?.delete(item.id))
    if (alive.current) refreshReservation(value => value + 1)
  }, [scope])
  const available = () => attachments.filter(item => !reserved.current.get(scope)?.has(item.id))
  return { ...composer, attachments, consume, error: enabled ? errors[scope] || '' : '',
    reserve, release, availableCount: available().length,
    clearError: () => setErrors(current => ({ ...current, [scope]: '' })),
    blocked: available().some(item => item.status !== 'ready' || !item.url),
    snapshot: () => readyCanvasAttachments(available(), projectId, canvasId),
  }
}
