import { SCRIPT_FILE_BYTES } from '../../../../electron/shared/scriptFiles'
import { parseOxlycLocalAssetUrl } from '../../../media/oxlycLocalAssetUrl'
import { toast } from '../../../ui/toast'
import i18n from '../../../i18n'
import { hostedAssetUrl, importWorkbenchLocalAssetFile } from '../../api/assetUploadApi'
import { readScriptFile } from '../../dramaAssets/readScriptFile'
import { currentImportTarget } from '../adapters/assetImportAdapter'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { categoryAllowsCreation } from '../model/categoryCreationPolicy'
import { namedScriptFile, SCRIPT_ICON_SIZE, scriptDocumentTitle, scriptFormat } from '../model/scriptDocument'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'

type ScriptPlacement = { basePosition: { x: number; y: number }; categoryId?: string; select?: boolean; exactPosition?: boolean }
type HostedDocument = { fileName: string; url: string; sizeBytes: number; title?: string; contentType?: string }

function assertCurrentScript(url: string) {
  const project = currentImportTarget().projectId
  const file = parseOxlycLocalAssetUrl(url)
  if (!project || file?.projectId !== project) throw new Error(i18n.t('generationCommon.scriptDocument.unavailable'))
}

export async function getProjectScriptFile(url: string, name: string, signal?: AbortSignal): Promise<File> {
  assertCurrentScript(url)
  const response = await fetch(url, { signal, cache: 'no-store' })
  if (!response.ok) throw new Error(i18n.t('generationCommon.scriptDocument.readFailed'))
  if (Number(response.headers.get('content-length')) > SCRIPT_FILE_BYTES)
    throw new Error(i18n.t('generationCommon.scriptDocument.tooLarge'))
  const blob = await response.blob()
  return new File([blob], name, { type: blob.type })
}

/** An attachment and its on-canvas icon share exactly one project-owned original. */
export function addHostedScriptDocument(doc: HostedDocument, options: ScriptPlacement): GenerationCanvasNode {
  const format = scriptFormat({ name: doc.fileName, type: doc.contentType })
  if (!format || !categoryAllowsCreation(options.categoryId, 'text')) throw new Error(i18n.t('generationCommon.scriptDocument.restricted'))
  assertCurrentScript(doc.url)
  return useGenerationCanvasStore.getState().addNode({
    kind: 'text', prompt: '', title: doc.title?.trim() || scriptDocumentTitle(doc.fileName, ''),
    categoryId: options.categoryId, select: options.select ?? false,
    position: options.basePosition, size: SCRIPT_ICON_SIZE, exactPosition: options.exactPosition,
    meta: {
      source: 'script-file', fileName: doc.fileName, scriptUrl: doc.url,
      scriptFormat: format.toUpperCase(), scriptSizeBytes: doc.sizeBytes,
    },
  })
}

export async function importScriptFilesToCanvas(files: readonly File[], options: ScriptPlacement): Promise<GenerationCanvasNode[]> {
  const target = currentImportTarget()
  if (!categoryAllowsCreation(options.categoryId, 'text')) return []
  const nodes: GenerationCanvasNode[] = []
  const errors: string[] = []
  // Read in order. Large PDFs must not cause multiple simultaneous copies of every file in memory.
  for (const file of files) {
    if (!target.isCurrent()) return []
    try {
      const format = scriptFormat(file)
      if (!format) throw new Error(i18n.t('generationCommon.scriptDocument.unsupported'))
      if (file.size > SCRIPT_FILE_BYTES) throw new Error(i18n.t('generationCommon.scriptDocument.tooLarge'))
      const input = namedScriptFile(file)
      const title = scriptDocumentTitle(file.name, await readScriptFile(input))
      if (!target.isCurrent()) return []
      const hosted = await importWorkbenchLocalAssetFile(input, input.name, { projectId: target.projectId })
      if (!target.isCurrent()) return []
      const columns = Math.min(4, Math.ceil(Math.sqrt(files.length)))
      const index = nodes.length
      const basePosition = {
        x: options.basePosition.x + index % columns * (SCRIPT_ICON_SIZE.width + 56),
        y: options.basePosition.y + Math.floor(index / columns) * (SCRIPT_ICON_SIZE.height + 56),
      }
      nodes.push(addHostedScriptDocument({ title, fileName: input.name, url: hostedAssetUrl(hosted), sizeBytes: file.size },
        { basePosition, categoryId: options.categoryId }))
    } catch (error) {
      errors.push(file.name + ' · ' + (error instanceof Error ? error.message : String(error)))
    }
  }
  if (!target.isCurrent()) return []
  if (errors.length) toast(errors.slice(0, 3).join(' · ') +
    (errors.length > 3 ? i18n.t('generationCommon.scriptDocument.failedCount', { count: errors.length }) : ''), 'error')
  if (options.select) nodes.forEach((node, i) => useGenerationCanvasStore.getState().selectNode(node.id, i > 0))
  return nodes
}
