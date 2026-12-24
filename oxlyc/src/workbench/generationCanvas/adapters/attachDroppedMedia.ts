import { getDesktopBridge } from '../../../desktop/bridge'
import { toast } from '../../../ui/toast'
import type { GenerationCanvasNode, GenerationNodeResult } from '../model/generationCanvasTypes'
import { currentImportTarget } from './assetImportAdapter'

export function attachDroppedMedia(node: GenerationCanvasNode, initial: GenerationNodeResult, meta: Record<string, unknown>) {
  const target = currentImportTarget()
  const attach = (result: GenerationNodeResult, name?: string) => {
    const current = target.readNode(node.id)
    if (!current) return
    target.updateNode(node.id, {
      result, history: [result], status: 'success',
      ...(name && current.title === node.title ? { title: name.replace(/\.[^.]+$/, '') } : {}),
      meta: { ...current.meta, ...meta },
    })
  }
  const api = getDesktopBridge()?.assets?.importRemoteUrl
  if (!api || !target.projectId || !initial.url || !/^(oxlyc-local:|https?:|data:)/.test(initial.url)) {
    attach(initial)
    return
  }
  return api({ projectId: target.projectId, url: initial.url, fileName: String(meta.fileName || node.title),
    kind: 'upload', copyToProject: true }).then(asset => {
    const url = typeof asset.data.url === 'string' && asset.data.url ? asset.data.url : initial.url
    attach({ ...initial, url, assetId: asset.id }, typeof url === 'string' && (url !== initial.url || url.includes('/.oxlyc/media/')) ? asset.name : undefined)
  }).catch(error => {
    target.updateNode(node.id, { status: 'error', error: String(error) })
    toast(String(error), 'error')
  })
}
