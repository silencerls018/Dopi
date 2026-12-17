import type { PromptReview } from './drama/assetPromptReview'

export type WritingPreviewSaved = {
  projectId: string
  scope: string
  revision: number
  started: boolean
  wantedCount: number
  cards: Array<{ id: string; name: string; category: 'character' | 'scene' | 'prop'; count: number }>
}

type SavedListener = (event: WritingPreviewSaved) => void
type SavePreview = (id: string, scope: string, revision: number, value: unknown) => Promise<number>

/** Never send prompt text, rules, visual references, or an entire library across
 * the context bridge just to signal that a card is ready. */
export function writingPreviewCards(value: unknown) {
  if (value == null) return { started: false, cards: [], wantedCount: 0 }
  const preview = value as PromptReview
  if (!Array.isArray(preview.changed) || !Array.isArray(preview.wanted)) throw new Error('写词预览格式无效')
  const wanted = new Set(preview.wanted)
  const cards = new Map<string, WritingPreviewSaved['cards'][number]>()
  for (const change of preview.changed) {
    const asset = change?.asset
    if (!asset?.id || !asset.name || asset.archived || !wanted.has(asset.id) || !change.prompt?.trim()) continue
    const { id, name, category } = asset
    cards.set(id, { id, name, category, count: 1 })
  }
  return { started: !!preview.started, cards: [...cards.values()], wantedCount: wanted.size }
}

/** Local observers only. A late save must not reach a listener mounted by a
 * different canvas while the main process was writing the previous one. */
export function writingPreviewBridge(save: SavePreview) {
  const listeners = new Map<SavedListener, string>()
  return {
    onWritingPreviewSaved(projectId: string, notify: SavedListener) {
      listeners.set(notify, projectId)
      return () => { listeners.delete(notify) }
    },
    async saveWritingPreview(id: string, scope: string, revision: number, value: unknown) {
      const current = [...listeners].filter(([, project]) => project === id)
      const saved = await save(id, scope, revision, value)
      if (current.length) {
        try {
          const event = { projectId: id, scope, revision: saved, ...writingPreviewCards(value) }
          for (const [notify] of current) {
            if (listeners.get(notify) !== id) continue
            try { notify(event) } catch { /* A detached renderer cannot invalidate a successful save. */ }
          }
        } catch { /* A future preview schema should leave the original save untouched. */ }
      }
      return saved
    },
  }
}
