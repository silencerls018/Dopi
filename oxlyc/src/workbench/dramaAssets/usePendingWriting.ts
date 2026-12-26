import { createContext, useEffect, useMemo, useState } from 'react'
import { promptReviewBasis, restorePromptReview, type PromptReview } from '../../../electron/shared/drama/assetPromptReview'
import { getDesktopBridge } from '../../desktop/bridge'
import type { LibraryDocument } from './librarySession'
import { useDramaDocument } from './dramaPopup'

export type Preview = { review?: PromptReview; issue?: string }
export const PendingWritingContext = createContext<Preview>({})

/** Reading a handoff must never start a new review, save a selection, or adopt a candidate. */
export function usePendingWriting(projectId: string, doc: LibraryDocument | null, reviewing: boolean) {
  const host = useDramaDocument().defaultView
  const script = doc?.skillSource?.script || doc?.importedScript || ''
  const title = doc?.library.title
  const [snapshot, setSnapshot] = useState<{ projectId: string; basis?: string; value?: unknown; issue?: string }>()
  useEffect(() => {
    const api = getDesktopBridge()?.dramaAssets
    if (!api || reviewing || title === undefined) return
    let sequence = 0
    const basis = promptReviewBasis(title, script)
    const load = async () => {
      const request = ++sequence
      try {
        const [preview, key] = await Promise.all([api.readWritingPreview(projectId, 'library'), basis])
        if (request === sequence) setSnapshot({ projectId, basis: key, value: preview.value })
      } catch {
        if (request === sequence) setSnapshot({ projectId, issue: '暂时无法读取候选提示词' })
      }
    }
    void load()
    const onAssistantSave = (event: Event) => {
      if ((event as CustomEvent<string>).detail === projectId) void load()
    }
    window.addEventListener('oxlyc-drama-prompt-preview', onAssistantSave)
    host?.addEventListener('focus', load)
    const stop = api.onWritingPreviewSaved?.(projectId, event => { if (event.scope === 'library') void load() })
    return () => {
      sequence++
      window.removeEventListener('oxlyc-drama-prompt-preview', onAssistantSave)
      host?.removeEventListener('focus', load)
      stop?.()
    }
  }, [projectId, host, title, script, reviewing])
  const library = doc?.library
  return useMemo<Preview>(() => {
    if (!library || reviewing || snapshot?.projectId !== projectId) return {}
    if (snapshot.issue) return { issue: snapshot.issue }
    if (!snapshot.value || !snapshot.basis) return {}
    try {
      const initial: PromptReview = { basis: snapshot.basis, category: 'all', scene: '', selection: '', wanted: [], accepted: [], changed: [] }
      const { review, outdated } = restorePromptReview(snapshot.value, initial, library)
      if (review.changed.length) return { review }
      if (outdated) return { issue: '资产已变化，' + outdated + ' 项候选提示词需重新核对' }
      return {}
    } catch {
      return { issue: '候选提示词格式异常，请检查项目备份' }
    }
  }, [snapshot, projectId, library, reviewing])
}
