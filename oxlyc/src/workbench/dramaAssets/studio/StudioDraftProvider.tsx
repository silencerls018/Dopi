import { useLayoutEffect, useState, type ReactNode } from 'react'
import type { LibraryDocument } from '../librarySession'
import { StudioDraftContext, StudioDrafts } from './studioDraft'

/** Mounted once per project window. Neither project data nor browser storage receives these drafts. */
export function StudioDraftProvider({ document, children }: { document: LibraryDocument | null; children: ReactNode }) {
  const [drafts] = useState(() => new StudioDrafts())
  const assets = document?.library.assets
  useLayoutEffect(() => { drafts.retain(assets ?? []) }, [assets, drafts])
  return <StudioDraftContext.Provider value={drafts}>{children}</StudioDraftContext.Provider>
}
