import { useState } from 'react'
import { projectTextDrafts } from './generationTextDrafts'
import { regenerationImage } from './imageRegeneration'
import type { LibraryDocument, LibrarySession } from './librarySession'
import type { VersionPrompt } from './generationWriting'
import type { DramaReferenceOverride } from './generationReferences'

// The short instruction and the full text are independent. Only explicitly
// entering image edit mode may pin the version as an input for generation.
export function useImageRetouch(session: LibrarySession, doc: LibraryDocument, version?: VersionPrompt) {
  const asset = version && doc.library.assets.find(item => item.id === version.assetId)
  const image = asset && regenerationImage(doc.generation[asset.id], version.mediaKey)
  const buffer = projectTextDrafts(session)
  const [request, setRequest] = useState<DramaReferenceOverride>()
  const [text, setText] = useState(() => asset && image ? buffer.read(doc, asset)?.retouch?.[image.mediaKey] ?? '' : '')
  const canStart = !!asset && !asset.identityReview && asset.dependencies.length <= 1 && !!image?.url && image.projectId === session.projectId
  function begin() {
    if (canStart) setRequest({ sourceId: asset.id, sourceName: asset.name, image, ownVersion: true })
  }
  function update(value: string) {
    if (!asset || !request) return
    setText(value)
    const retouch = { ...buffer.read(doc, asset)?.retouch }
    if (value) retouch[request.image.mediaKey] = value
    else delete retouch[request.image.mediaKey]
    buffer.stage(doc, asset, { retouch: Object.keys(retouch).length ? retouch : undefined })
  }
  return { request, text, update, begin: canStart ? begin : undefined, end: () => setRequest(undefined) }
}
