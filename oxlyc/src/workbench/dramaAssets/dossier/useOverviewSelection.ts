import { useLayoutEffect, useMemo, useState } from 'react'
import { canReviewDramaImages } from '../generation'
import type { LibraryDocument } from '../librarySession'
import type { DramaAsset } from '../model'
import type { AssetBrowser } from './useAssetBrowser'

/** Membership always comes from visible, live production assets. Narrowing a
 * filter removes hidden picks so clearing it can never reselect them silently. */
export function useOverviewSelection(browser: AssetBrowser, doc: LibraryDocument | null, missing: (asset: DramaAsset) => boolean) {
  const [chosen, setChosen] = useState<Set<string>>()
  const [writingIds, setWritingIds] = useState<string[]>()
  const { visible, active } = browser
  const selected = useMemo(() => chosen ? visible.filter(a => chosen.has(a.id)) : [], [chosen, visible])
  const wholeProject = !!selected.length && selected.length === active.length
  const missingIds = selected.filter(missing).map(a => a.id)
  const hasCandidates = selected.some(asset => canReviewDramaImages(doc?.generation[asset.id]) ||
    doc?.candidateReviewChoices?.[asset.id]) || (wholeProject && !!Object.keys(doc?.candidateReviewChoices ?? {}).length)
  const writing = useMemo(() => {
    if (!writingIds) return visible
    const scope = new Set(writingIds)
    return active.filter(a => scope.has(a.id))
  }, [writingIds, visible, active])
  useLayoutEffect(() => {
    if (!chosen) return
    if (!active.length) setChosen(undefined)
    else if (selected.length !== chosen.size) setChosen(new Set(selected.map(asset => asset.id)))
  }, [chosen, selected, active])
  function toggle(id: string) {
    setChosen(prev => {
      if (!prev) return prev
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  function close() {
    setChosen(undefined)
    setWritingIds(undefined)
  }
  return {
    picking: !!chosen, selected, wholeProject, missingIds, hasCandidates, writing, writingIds, setWritingIds,
    change: (ids: string[]) => setChosen(new Set(ids)),
    selection: chosen ? { ids: chosen, onToggle: toggle } : undefined,
    close,
  }
}
