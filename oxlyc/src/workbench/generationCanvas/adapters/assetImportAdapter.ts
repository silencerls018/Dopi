import {
  hostedAssetUrl,
  importWorkbenchLocalAssetFile,
  recoverImportedWorkbenchLocalAssetFile,
  type WorkbenchAssetDto,
} from '../../api/assetUploadApi'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { dropKindFromFile } from '../model/nodeAssetDrop'
import { readVideoDurationSeconds } from '../../../media/videoDurationProbe'
import { getGenerationNodeFootprintSize } from '../model/generationNodeKinds'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { positionInsertionBatch } from '../store/positionInsertionBatch'
import { getInsertionViewport } from '../store/insertionViewport'
import { getDefaultCategoryForNodeKind } from '../model/generationCanvasTypes'
import { nodeTitleFromFileName } from '../model/nodeTitleFromFileName'
import { getDesktopActiveProjectId } from '../../../desktop/activeProject'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'

export const GENERATION_CANVAS_IMAGE_IMPORT_MAX_BYTES = 30 * 1024 * 1024
// 视频文件远大于图片，单独给宽上限；本地优先 App，用户导入自己的片段。
export const GENERATION_CANVAS_VIDEO_IMPORT_MAX_BYTES = 600 * 1024 * 1024
export const GENERATION_CANVAS_AUDIO_IMPORT_MAX_BYTES = 200 * 1024 * 1024
const DATA_URL_FALLBACK_MAX_BYTES = 512 * 1024

export type GenerationAssetImportItem = {
  node: GenerationCanvasNode
  file: File
  kind: 'image' | 'video' | 'audio'
}

export type GenerationAssetImportResult = {
  created: GenerationAssetImportItem[]
  skippedDuplicateCount: number
  skippedTooLargeCount: number
  /** 上传/落盘失败、最终落 error 态的数量（让调用方提示「N 张导入失败」）。 */
  failedCount: number
}

export type ImportImageFilesOptions = {
  basePosition: { x: number; y: number }
  categoryId?: string
  createObjectUrl?: (file: File) => string
  revokeObjectUrl?: (url: string) => void
  readImageDimensions?: (url: string) => Promise<ImageDimensions | null>
  readVideoDuration?: (url: string) => Promise<number | null>
  uploadFile?: typeof importWorkbenchLocalAssetFile
  recoverFile?: typeof recoverImportedWorkbenchLocalAssetFile
  exactPosition?: boolean
}

type ImageDimensions = {
  width: number
  height: number
}

function isValidImageDimensions(value: ImageDimensions | null): value is ImageDimensions {
  return Boolean(
    value &&
    Number.isFinite(value.width) &&
    Number.isFinite(value.height) &&
    value.width > 0 &&
    value.height > 0,
  )
}

function previewHeightForDimensions(dimensions: ImageDimensions): number {
  const nodeWidth = nodeWidthForDimensions(dimensions)
  const rawHeight = Math.round(nodeWidth * (dimensions.height / dimensions.width))
  return Math.min(520, Math.max(120, rawHeight))
}

function nodeWidthForDimensions(dimensions: ImageDimensions): number {
  const aspectRatio = dimensions.width / dimensions.height
  if (aspectRatio >= 1.75) return 420
  if (aspectRatio <= 0.72) return 260
  return 340
}

function nodeSizeForDimensions(dimensions: ImageDimensions | null): { width: number; height: number } | undefined {
  if (!isValidImageDimensions(dimensions)) return undefined
  return {
    width: nodeWidthForDimensions(dimensions),
    height: previewHeightForDimensions(dimensions) + 188,
  }
}

function imageMetaForDimensions(dimensions: ImageDimensions | null): Record<string, unknown> {
  if (!isValidImageDimensions(dimensions)) return {}
  return {
    imageWidth: dimensions.width,
    imageHeight: dimensions.height,
    imageAspectRatio: dimensions.width / dimensions.height,
    previewHeight: previewHeightForDimensions(dimensions),
  }
}

function layoutColumns(count: number): number {
  if (count <= 1) return 1
  return Math.min(4, Math.ceil(Math.sqrt(count)))
}

function layoutImportPositions(
  basePosition: { x: number; y: number },
  items: Array<{ kind: 'image' | 'video' | 'audio'; size: { width: number; height: number } | undefined }>,
): Array<{ x: number; y: number }> {
  const columns = layoutColumns(items.length)
  const footprints = items.map(({ kind, size }) => getGenerationNodeFootprintSize(kind === 'audio' ? 'audio' : 'asset', size))
  const cellWidth = Math.max(...footprints.map((size) => size.width)) + 36
  const cellHeight = Math.max(...footprints.map((size) => size.height)) + 36
  return items.map((_, index) => ({
    x: Math.round(basePosition.x + (index % columns) * cellWidth),
    y: Math.round(basePosition.y + Math.floor(index / columns) * cellHeight),
  }))
}

function readBrowserImageDimensions(url: string): Promise<ImageDimensions | null> {
  if (typeof Image === 'undefined') return Promise.resolve(null)
  return new Promise((resolve) => {
    const image = new Image()
    image.onload = () => {
      resolve({
        width: image.naturalWidth || image.width,
        height: image.naturalHeight || image.height,
      })
    }
    image.onerror = () => resolve(null)
    image.src = url
  })
}

// Limit simultaneous decoding/copies, never the number of accepted files.
async function mapImportBatches<T, R>(items: T[], task: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results: R[] = []
  const concurrency = 4
  for (let offset = 0; offset < items.length; offset += concurrency) {
    if (offset) await new Promise<void>(resolve => setTimeout(resolve, 0))
    results.push(...await Promise.all(items.slice(offset, offset + concurrency).map((item, index) => task(item, offset + index))))
  }
  return results
}

export function currentImportTarget() {
  const opening = useProjectCanvasStore.getState()
  const desktopProjectId = getDesktopActiveProjectId()
  const ownsProject = () => useProjectCanvasStore.getState().projectId === opening.projectId
    && getDesktopActiveProjectId() === desktopProjectId
  const isCurrent = () => ownsProject() && useProjectCanvasStore.getState().activeCanvasId === opening.activeCanvasId
  const readNode = (nodeId: string) => {
    if (!ownsProject()) return undefined
    const nodes = isCurrent() ? useGenerationCanvasStore.getState().nodes
      : useProjectCanvasStore.getState().canvases.find(entry => entry.id === opening.activeCanvasId)?.snapshot.nodes
    return nodes?.find(node => node.id === nodeId)
  }
  return {
    projectId: opening.projectId || desktopProjectId,
    isCurrent,
    readNode,
    updateNode: (nodeId: string, patch: Partial<GenerationCanvasNode>) => {
      if (!readNode(nodeId)) return
      if (isCurrent()) {
        useGenerationCanvasStore.getState().updateNode(nodeId, patch)
        return
      }
      // A copy already in flight still belongs to the original scene after a switch.
      useProjectCanvasStore.setState(state => ({
        canvases: state.canvases.map(entry => entry.id !== opening.activeCanvasId ? entry : {
          ...entry, updatedAt: Date.now(), snapshot: { ...entry.snapshot,
            nodes: entry.snapshot.nodes.map(node => node.id === nodeId ? { ...node, ...patch } : node),
          },
        }),
      }))
      useGenerationCanvasStore.getState().commitPersistedChange()
    },
  }
}

function readFileDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : ''
      if (result) resolve(result)
      else reject(new Error('failed to read image data url'))
    }
    reader.onerror = () => reject(new Error('failed to read image data url'))
    reader.readAsDataURL(file)
  })
}

/** 图片/视频落素材节点；音频落现有声音节点，三类共用同一上传与持久化路径。 */
function importKindForFile(file: File): 'image' | 'video' | 'audio' | null {
  const kind = dropKindFromFile(file)
  return kind === 'image' || kind === 'video' || kind === 'audio' ? kind : null
}

export function filterImportableMediaFiles(files: File[]): {
  files: File[]
  skippedDuplicateCount: number
  skippedTooLargeCount: number
} {
  const seen = new Set<File>()
  let skippedDuplicateCount = 0
  let skippedTooLargeCount = 0
  const out: File[] = []
  for (const file of files) {
    const kind = importKindForFile(file)
    if (!kind) continue
    if (seen.has(file)) {
      skippedDuplicateCount += 1
      continue
    }
    seen.add(file)
    const maxBytes = kind === 'video'
      ? GENERATION_CANVAS_VIDEO_IMPORT_MAX_BYTES
      : kind === 'audio'
        ? GENERATION_CANVAS_AUDIO_IMPORT_MAX_BYTES
        : GENERATION_CANVAS_IMAGE_IMPORT_MAX_BYTES
    if ((typeof file.size === 'number' ? file.size : 0) > maxBytes) {
      skippedTooLargeCount += 1
      continue
    }
    out.push(file)
  }
  return { files: out, skippedDuplicateCount, skippedTooLargeCount }
}

type AssetUploadDeps = {
  uploadFile: (file: File, label: string, meta: { ownerNodeId: string; projectId?: string }) => Promise<WorkbenchAssetDto>
  recoverFile: (file: File) => Promise<WorkbenchAssetDto | null>
  probeVideoDuration: (url: string) => Promise<number | null>
  target: ReturnType<typeof currentImportTarget>
}

// 上传失败（无 data-url 兜底）的 File 留存——供节点「重试导入」复用（C3：此前失败即死，只能删了重拖）。
// File 不可持久化故只活在内存，重启即清（重启后节点仍是 error 态，文案引导重新导入）。
const pendingRetryImports = new Map<string, { file: File; kind: 'image' | 'video' | 'audio'; projectId: string }>()

export function clearPendingRetryImports(): void {
  pendingRetryImports.clear()
}

// 单文件「上传→落节点」的单一实现：初次导入与「重试」共用（P1 不造并行版）。返回 true=成功。
async function uploadAndApplyAssetToNode(
  nodeId: string,
  file: File,
  kind: 'image' | 'video' | 'audio',
  deps: AssetUploadDeps,
): Promise<boolean> {
  let hosted: WorkbenchAssetDto | null
  try {
    hosted = await deps.uploadFile(file, file.name, {
      ownerNodeId: nodeId,
      projectId: deps.target.projectId || undefined,
    })
  } catch {
    hosted = await deps.recoverFile(file).catch(() => null)
  }
  if (!deps.target.readNode(nodeId)) return false
  const hostedUrl = hostedAssetUrl(hosted)
  if (!hostedUrl) {
    // 图片可在极小阈值内退化成 data-url 落盘；视频体积过大不做兜底（报错 + 留 File 供重试）。
    const canPersistSmallFallback = kind === 'image' && (typeof file.size === 'number' ? file.size : 0) <= DATA_URL_FALLBACK_MAX_BYTES
    const fallbackResult = canPersistSmallFallback
      ? { id: `local-${nodeId}-${Date.now()}`, type: 'image' as const, url: await readFileDataUrl(file), createdAt: Date.now() }
      : null
    if (fallbackResult) pendingRetryImports.delete(nodeId)
    else pendingRetryImports.set(nodeId, { file, kind, projectId: deps.target.projectId })
    if (!deps.target.readNode(nodeId)) return false
    deps.target.updateNode(nodeId, {
      ...(fallbackResult ? { result: fallbackResult, history: [fallbackResult] } : {}),
      status: fallbackResult ? 'success' : 'error',
      error: fallbackResult ? undefined : '本地素材复制失败，可点节点上的「重试导入」',
      meta: {
        ...(deps.target.readNode(nodeId)?.meta || {}),
        uploadStatus: 'local-only',
        localOnly: true,
        persistable: Boolean(fallbackResult),
        retryableImport: !fallbackResult,
      },
    })
    return Boolean(fallbackResult)
  }
  const videoDuration = kind === 'video' ? await deps.probeVideoDuration(hostedUrl).catch(() => null) : null
  const current = deps.target.readNode(nodeId)
  if (!current) return false
  const importedTitle = hostedUrl.includes('/.oxlyc/media/') && hosted?.name && current.title === nodeTitleFromFileName(file.name, '')
    ? nodeTitleFromFileName(hosted.name, current.title) : current.title
  const hostedResult = {
    id: `asset-${nodeId}-${hosted?.id || Date.now()}`,
    type: kind,
    url: hostedUrl,
    assetId: hosted?.id,
    raw: { asset: hosted },
    createdAt: Date.now(),
  }
  pendingRetryImports.delete(nodeId)
  deps.target.updateNode(nodeId, {
    title: importedTitle,
    result: hostedResult,
    history: [hostedResult],
    status: 'success',
    meta: {
      ...(deps.target.readNode(nodeId)?.meta || {}),
      source: 'asset-upload',
      uploadStatus: 'uploaded',
      localOnly: false,
      retryableImport: false,
      serverAssetId: hosted?.id,
      ...(kind === 'audio' ? { audioFilename: file.name, audioMime: file.type } : {}),
      ...(videoDuration && videoDuration > 0 ? { videoDuration } : {}),
    },
  })
  return true
}

/** 节点「重试导入」：复用留存的 File 重新上传（C3）。无留存（重启/已成功）→ 返回 false。 */
export async function retryLocalAssetImport(nodeId: string): Promise<boolean> {
  const pending = pendingRetryImports.get(nodeId)
  if (!pending) return false
  const target = currentImportTarget()
  if (pending.projectId !== target.projectId) return false
  useGenerationCanvasStore.getState().updateNode(nodeId, { status: 'queued', error: undefined })
  return uploadAndApplyAssetToNode(nodeId, pending.file, pending.kind, {
    uploadFile: importWorkbenchLocalAssetFile,
    recoverFile: recoverImportedWorkbenchLocalAssetFile,
    probeVideoDuration: readVideoDurationSeconds,
    target,
  })
}

export async function importLocalMediaFilesToGenerationCanvas(
  inputFiles: File[],
  options: ImportImageFilesOptions,
): Promise<GenerationAssetImportResult> {
  const createObjectUrl = options.createObjectUrl ?? ((file: File) => URL.createObjectURL(file))
  const revokeObjectUrl = options.revokeObjectUrl ?? ((url: string) => URL.revokeObjectURL(url))
  const readImageDimensions = options.readImageDimensions ?? readBrowserImageDimensions
  const probeVideoDuration = options.readVideoDuration ?? readVideoDurationSeconds
  const uploadFile = options.uploadFile ?? importWorkbenchLocalAssetFile
  const recoverFile = options.recoverFile ?? recoverImportedWorkbenchLocalAssetFile
  const filtered = filterImportableMediaFiles(inputFiles)
  const created: GenerationAssetImportItem[] = []
  const accepted = filtered.files
  const target = currentImportTarget()
  if (!accepted.length) {
    return {
      created,
      skippedDuplicateCount: filtered.skippedDuplicateCount,
      skippedTooLargeCount: filtered.skippedTooLargeCount,
      failedCount: 0,
    }
  }

  const prepared = await mapImportBatches(accepted, async (file) => {
    const kind = importKindForFile(file) ?? 'image'
    // 视频不在导入时离屏读尺寸（节点渲染的 onLoadedMetadata 会回填 W/H + 真实时长，单源 catch-all）；
    // 图片仍即时读尺寸以定节点初始大小。
    let dimensions: ImageDimensions | null = null
    if (kind === 'image' && target.isCurrent()) {
      const objectUrl = createObjectUrl(file)
      try {
        dimensions = await readImageDimensions(objectUrl)
      } catch { /* A failed preview probe must not discard the file or its siblings. */ }
      finally { revokeObjectUrl(objectUrl) }
    }
    const size = nodeSizeForDimensions(dimensions)
    return { file, kind, dimensions, size }
  })
  const positions = layoutImportPositions(options.basePosition, prepared)
  const boxes = prepared.map(({ kind, size }, index) => ({
    kind: kind === 'audio' ? 'audio' as const : 'asset' as const,
    size, categoryId: options.categoryId ?? getDefaultCategoryForNodeKind(kind === 'audio' ? 'audio' : 'asset'), position: positions[index],
  }))
  const placed = options.exactPosition && !boxes.some(node => getInsertionViewport(node.categoryId))
    ? boxes : positionInsertionBatch(boxes, useGenerationCanvasStore.getState().nodes)

  const imported = await mapImportBatches(prepared, async ({ dimensions, file, kind, size }, index) => {
    if (!target.isCurrent()) return false
    const node = useGenerationCanvasStore.getState().addNode({
      kind: kind === 'audio' ? 'audio' : 'asset',
      title: nodeTitleFromFileName(file.name, kind === 'video' ? '参考视频' : kind === 'audio' ? '音频' : '参考图片'),
      prompt: '',
      position: placed[index].position,
      size,
      categoryId: options.categoryId,
      exactPosition: true,
    })
    useGenerationCanvasStore.getState().updateNode(node.id, {
      ...(size ? { size } : {}),
      status: 'queued',
      meta: {
        ...(node.meta || {}),
        source: 'local-drop',
        fileName: file.name,
        uploadStatus: 'uploading',
        ...imageMetaForDimensions(dimensions),
      },
    }, { persist: false })
    created.push({ node, file, kind })
    try {
      return await uploadAndApplyAssetToNode(node.id, file, kind, { uploadFile, recoverFile, probeVideoDuration, target })
    } catch {
      if (target.readNode(node.id)) {
        pendingRetryImports.set(node.id, { file, kind, projectId: target.projectId })
        target.updateNode(node.id, {
          status: 'error', error: '本地素材复制失败，可点节点上的「重试导入」',
          meta: { ...target.readNode(node.id)?.meta,
            uploadStatus: 'local-only', retryableImport: true },
        })
      }
      return false
    }
  })

  return {
    created,
    skippedDuplicateCount: filtered.skippedDuplicateCount,
    skippedTooLargeCount: filtered.skippedTooLargeCount,
    failedCount: imported.filter(ok => !ok).length,
  }
}
