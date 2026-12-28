import { useEffect, useMemo, useRef, useState } from 'react'
import { missingImageScope } from '../../../electron/shared/drama/missingImages'
import type { DramaLibraryRequest } from '../../../electron/shared/dramaAnalysisTool'
import type { DramaAsset } from './model'
import { useActiveDramaGenerationAssets, type LibraryDocument, type LibrarySession } from './librarySession'

export function useMissingImages(session: LibrarySession, doc: LibraryDocument | null) {
  const busy = useActiveDramaGenerationAssets(session.projectId)
  return useMemo(() => {
    const scope = missingImageScope(doc, busy, session.projectId)
    const include = new Set(scope.ids)
    return { ...scope, includes: (asset: DramaAsset) => include.has(asset.id) }
  }, [session, doc, busy])
}

/** Re-read project state on a link click. A chat receipt is not a generation
 * grant, and must not replace an editor or reopen the panel after dismissal. */
export function useMissingPreviewRequest(session: LibrarySession, request: DramaLibraryRequest, editing: boolean,
  open: () => void) {
  const [loaded, setLoaded] = useState<DramaLibraryRequest>()
  const handled = useRef<DramaLibraryRequest>(undefined)
  useEffect(() => {
    if (!request.openMissing) return
    let current = true
    void session.load('publication').then(() => {
      if (current && !session.snapshot().error) setLoaded(request)
    })
    return () => { current = false }
  }, [request, session])
  useEffect(() => {
    if (!request.openMissing || request !== loaded || editing || handled.current === request) return
    handled.current = request
    open()
  }, [request, loaded, editing, open])
}
