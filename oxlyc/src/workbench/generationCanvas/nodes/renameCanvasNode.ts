import i18n from '../../../i18n'
import { toast } from '../../../ui/toast'
import { referenceFileKey } from '../../../../electron/shared/drama/canvasCardImage'
import { referenceAssetKindForNode } from '../agent/referenceEdgeCapability'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'

/** Both title editors save duplicate names. Explain how to choose a reference when files differ. */
export function renameCanvasNode(nodeId: string, title: string): void {
  const graph = useGenerationCanvasStore.getState()
  const source = graph.nodes.find(node => node.id === nodeId)
  if (!source || source.title === title) return
  graph.updateNode(nodeId, { title }, { canvasTitleEdit: true })

  const name = title.normalize('NFKC').trim().toLowerCase()
  const kind = referenceAssetKindForNode(source)
  if (!name || !kind || source.meta?.projectReferenceProxy) return
  const sourceId = source.meta?.classificationMirrorOf || source.id
  const url = source.result?.url
  const duplicate = graph.nodes.some(other =>
    (other.meta?.classificationMirrorOf || other.id) !== sourceId && !other.meta?.projectReferenceProxy &&
    other.title.normalize('NFKC').trim().toLowerCase() === name && referenceAssetKindForNode(other) === kind &&
    (!url || !other.result?.url || referenceFileKey(kind, url) !== referenceFileKey(kind, other.result.url)))
  if (duplicate) toast(i18n.t('generationCommon.node.duplicateReferenceName', { name: title }), 'info')
}
