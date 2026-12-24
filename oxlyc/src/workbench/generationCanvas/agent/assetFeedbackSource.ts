import { dramaVideoAssetDirectory } from '../../../../electron/shared/drama/videoAssetDirectory'
import { createDramaVideoLookup } from '../../../../electron/shared/drama/videoReferenceLookup'
import type { LibraryDocument } from '../../dramaAssets/librarySession'
import { loadDramaLibrary } from '../../dramaAssets/persistence'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { parseOxlycLocalAssetUrl } from '../../../media/oxlycLocalAssetUrl'

export async function assetFeedbackSource(doc: LibraryDocument, projectId: string, node: GenerationCanvasNode) {
  const directory = dramaVideoAssetDirectory(doc, projectId)
  const pinnedId = node.meta?.dramaImageVersionId
  let card = createDramaVideoLookup(directory)(node)?.card
  let copied = false
  const url = node.result?.url
  // Files dragged from the export folder have a new URL and often no prompt or asset ID.
  // Library images are content-addressed. Match the actual bytes before attributing a version's text.
  if (!card && directory.some(row => row.imageUrl) && url && node.result?.type === 'image' && parseOxlycLocalAssetUrl(url)?.projectId === projectId) {
    const response = await fetch(url)
    if (response.ok && Number(response.headers.get('Content-Length')) <= 64 * 1024 * 1024) {
      const hash = await crypto.subtle.digest('SHA-256', await response.arrayBuffer())
      const hex = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('')
      const sameImage = directory.filter(row => parseOxlycLocalAssetUrl(row.imageUrl)?.relativePath.startsWith('.oxlyc/drama-media/' + hex + '.'))
      const matches = sameImage.length === 1 ? sameImage : sameImage.filter(row => row.name === node.title || row.imageVersionId === pinnedId && !!pinnedId)
      if (matches.length === 1) { card = matches[0]; copied = true }
    }
  }
  if (!card) return
  const asset = doc.library.assets.find(a => a.id === (card.sourceAssetId || card.id))
  if (!asset) return
  const record = doc.generation[asset.id]
  const image = [record?.selected, record?.provisional, ...(record?.history ?? [])].find(item =>
    item?.projectId === projectId && item.url === card.imageUrl &&
    (copied || url === item.url || pinnedId === card.imageVersionId && typeof pinnedId === 'string') &&
    (!card.imageVersionId || card.imageVersionId === asset.id + ':image:' + encodeURIComponent(item.mediaKey || item.url)))
  const key = image?.mediaKey
  const meta = doc.skillSource?.raw.meta
  const projectStyle = meta && typeof meta === 'object' && 'style' in meta && typeof meta.style === 'string' ? meta.style : undefined
  return { assetId: asset.id, name: card.name, category: card.category, variant: asset.variant, assetPrompt: asset.prompt,
    projectStyle,
    versionPrompt: key ? record?.writingByImage?.[key]?.prompt : undefined,
    editedVersionPrompt: key ? record?.editedPrompts?.[key]?.prompt : undefined,
    sceneIds: card.sceneIds, evidence: asset.usages.filter(u => u.quote?.trim()).slice(0, 4)
      .map(u => ({ scene: u.sceneId, text: u.quote, state: u.state, outfit: u.fit })) }
}

export async function loadAssetFeedbackSource(projectId: string, node: GenerationCanvasNode) {
  // A shot's own prompt and provenance already travel with the canvas node.
  if (node.kind === 'video' || node.result?.type === 'video') return
  if (!node.result?.url && !node.meta?.dramaAssetId && !node.meta?.assetId) return
  const { document } = await loadDramaLibrary<LibraryDocument>(projectId)
  return document && assetFeedbackSource(document, projectId, node)
}
