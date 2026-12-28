import { getDesktopBridge } from '../../desktop/bridge'
import { parseOxlycLocalAssetUrl } from '../../media/oxlycLocalAssetUrl'
import { toast } from '../../ui/toast'
import { organizeMediaFile } from '../assets/organizeMediaFile'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { useGenerationCanvasStore } from './store/generationCanvasStore'
import { readNodeVisualTag, type NodeVisualTag } from './nodes/nodeVisualTag'
import type { GenerationCanvasNode } from './model/generationCanvasTypes'
import { isScriptDocumentNode } from './model/scriptDocument'

function nodeFileUrl(node: GenerationCanvasNode) {
  if (isScriptDocumentNode(node) && typeof node.meta?.scriptUrl === 'string') return node.meta.scriptUrl
  return node.kind === 'text' && typeof node.meta?.markdownLinkUrl === 'string' ? node.meta.markdownLinkUrl : node.result?.url
}

/** File classifications may be shared. An explicit canvas placement belongs to one node. */
function publishMediaDetails(projectId: string, url: string, fileTitle?: string, tag?: NodeVisualTag | null) {
  const project = useProjectCanvasStore.getState()
  if (project.projectId !== projectId) return
  const audioRename = fileTitle !== undefined && Object.prototype.hasOwnProperty.call(project.audioAssetNames, url) && project.audioAssetNames[url] !== fileTitle
  if (tag === undefined && !audioRename) return
  const patch = (node: GenerationCanvasNode) => {
    if (tag === undefined || node.meta?.canvasVisualTagOverride || nodeFileUrl(node) !== url || readNodeVisualTag(node) === tag) return
    return { meta: { ...node.meta, visualTag: tag || undefined, visualTagSource: 'manual' } }
  }
  const store = useGenerationCanvasStore.getState()
  for (const node of store.nodes) {
    const update = patch(node)
    if (update) store.updateNode(node.id, update, { undo: false })
  }
  let changed = false
  const canvases = project.canvases.map(canvas => {
    if (canvas.id === project.activeCanvasId) return canvas
    let dirty = false
    const nodes = canvas.snapshot.nodes.map(node => {
      const update = patch(node)
      if (!update) return node
      dirty = true
      return { ...node, ...update }
    })
    if (!dirty) return canvas
    changed = true
    return { ...canvas, updatedAt: Date.now(), snapshot: { ...canvas.snapshot, nodes } }
  })
  if (changed || audioRename) {
    useProjectCanvasStore.setState({ canvases, ...(audioRename ? { audioAssetNames: { ...project.audioAssetNames, [url]: fileTitle } } : {}) })
    store.commitPersistedChange()
  }
}

export function initManagedMediaSync() {
  const organize = getDesktopBridge()?.assets?.organize
  if (!organize) return () => {}
  let applying = false
  const latest = new Map<string, object>()
  return useGenerationCanvasStore.subscribe((state, prior) => {
    const nodes = state.nodes
    if (applying || nodes === prior.nodes || state.persistRevision === prior.persistRevision) return
    const previous = prior.nodes
    const project = useProjectCanvasStore.getState()
    const before = new Map(previous.map(node => [node.id, node]))
    const submitted = new Map<string, { title: string; tag?: NodeVisualTag | null }>()
    for (const node of nodes) {
      const old = before.get(node.id)
      if (!old || old === node) continue
      const url = nodeFileUrl(node)
      if (!url) continue
      const arrived = url !== nodeFileUrl(old)
      const imported = arrived && ['asset-upload', 'workspace-file', 'asset-library', 'asset-browser-upload'].includes(String(node.meta?.source))
      // A cover title belongs to this icon. Other copies and assistant attachments share the original.
      const renamed = !isScriptDocumentNode(node) && node.title !== old.title
      const nextTag = readNodeVisualTag(node)
      // Check both sides: undo can restore a legacy, file-backed manual tag.
      const canvasOnly = node.meta?.canvasVisualTagOverride || old.meta?.canvasVisualTagOverride
      const classified = !canvasOnly && nextTag !== readNodeVisualTag(old) && (node.meta?.visualTagSource === 'manual' || node.meta?.source === 'asset-browser-upload')
      const localized = arrived && !node.meta?.classificationMirrorOf && ['image','video','audio'].includes(node.kind)
        && node.meta?.source !== 'asset-library' && node.meta?.source !== 'workspace-file'
      if (!renamed && !classified && !imported && !localized) continue
      const file = parseOxlycLocalAssetUrl(url)
      if (!file || file.projectId !== project.projectId) continue
      if (arrived && !file.relativePath.startsWith('.oxlyc/media/')) continue
      const tag = !canvasOnly && (classified || node.meta?.visualTagSource === 'manual' || (imported && nextTag)) ? nextTag : undefined
      const sameFile = submitted.get(url)
      if (sameFile && sameFile.title === node.title && sameFile.tag === tag) continue
      submitted.set(url, { title: node.title, tag })
      const request = {}
      latest.set(url, request)
      void organizeMediaFile(organize, { ...file, title: node.title, tag }).then(result => {
        if (!result || latest.get(url) !== request) return
        applying = true
        try { publishMediaDetails(file.projectId, url, result.title, tag) }
        finally { applying = false }
      }).catch(error => {
        if (latest.get(url) !== request || useProjectCanvasStore.getState().projectId !== file.projectId) return
        applying = true
        try { if (!arrived && classified) publishMediaDetails(file.projectId, url, undefined, readNodeVisualTag(old)) }
        finally { applying = false }
        toast(error instanceof Error ? error.message : String(error), 'error')
      }).finally(() => { if (latest.get(url) === request) latest.delete(url) })
    }
  })
}
